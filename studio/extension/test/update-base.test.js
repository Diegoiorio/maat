'use strict';
require('./lang-it');
// «Aggiorna dal main» (lib/update-base.js, lib/update-base-host.js): il ramo principale portato dentro il ramo della task
// con un'unione nel worktree della task. Repository git veri in cartelle temporanee: aggiornamento pulito, conflitto
// (niente cambia), rifiuti (agente al lavoro, test, unione, task occupata), modifiche non salvate, punto di ripristino e
// annullamento, quanto è indietro, test da rifare dopo, il messaggio per l'agente. Più i pulsanti e il tasto u del pannello.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const A = require('../lib/actions');
const G = require('../lib/git');
const M = require('../lib/model');
const S = require('../lib/studio');
const CP = require('../lib/checkpoints');
const UB = require('../lib/update-base');
const UBH = require('../lib/update-base-host');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const write = (dir, f, c) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); };
function commit(dir, files, msg) { for (const [f, c] of Object.entries(files)) write(dir, f, c); sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', msg); }

// Un progetto «negozio» con una task che ha un suo commit, e il ramo principale andato avanti di `ahead` commit.
async function setup({ ahead = 2, mainFile = 'b.js', taskFile = 'a.js', conflict = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ub-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  commit(repo, { 'a.js': 'const a = 1;\n', 'b.js': 'const b = 1;\n' }, 'inizio');
  const t = await A.createTask(repo, { request: 'Sconti sul carrello', mode: 'free' });
  commit(t.worktree, { [taskFile]: conflict ? 'const a = "task";\n' : 'const a = 2; // task\n' }, 'lavoro della task');
  for (let i = 1; i <= ahead; i++) commit(repo, { [conflict && i === 1 ? 'a.js' : mainFile]: conflict && i === 1 ? 'const a = "main";\n' : `const b = ${i + 1};\n` }, `main ${i}`);
  return { root, repo, t, wt: t.worktree };
}
const state = async wt => ({ head: await G.revParse(wt, 'HEAD'), tree: await G.contentTree(wt), status: sh(wt, 'status', '--porcelain', '--untracked-files=all'), branch: await G.currentBranch(wt) });
const midway = wt => fs.existsSync(path.resolve(wt, sh(wt, 'rev-parse', '--git-path', 'MERGE_HEAD')));

test('quanto è indietro: il conteggio dei commit del ramo principale che la task non ha, anche nel modello', async () => {
  const { repo, wt, t } = await setup({ ahead: 3 });
  assert.strictEqual(await G.behindCount(wt, 'main'), 3);
  assert.strictEqual(await G.behindCount(wt, 'HEAD'), 0, 'base «HEAD»: non si sa, 0');
  assert.strictEqual(await G.behindCount(wt, 'non-esiste'), 0);
  const p = await M.collectProject(repo, { simulateMerges: false });
  assert.strictEqual(p.tasks.find(x => x.id === t.id).behind, 3);
});

test('aggiornamento pulito: unione (non rebase) nel ramo della task, cartella principale intatta, punto di ripristino, registro e cronologia', async () => {
  const { repo, wt, t } = await setup({ ahead: 2 });
  const mainBefore = { head: sh(repo, 'rev-parse', 'HEAD'), status: sh(repo, 'status', '--porcelain'), branch: sh(repo, 'branch', '--show-current') };
  const before = await state(wt);
  const own = sh(wt, 'rev-parse', 'HEAD'); // il commit della task: deve restare com'è (niente rebase)
  const r = await UB.updateFromBase(repo, t.id);
  assert.strictEqual(r.behind, 2);
  assert.strictEqual(r.base, 'main');
  assert.strictEqual(r.before, before.head);
  assert.strictEqual(r.fastForward, false);
  const parents = sh(wt, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').slice(1);
  assert.deepStrictEqual(parents, [own, sh(repo, 'rev-parse', 'main')], 'un commit d\'unione: la cima di prima + quella del ramo principale');
  assert.strictEqual(sh(wt, 'log', '-1', '--format=%s'), 'Maat: aggiorna «Sconti sul carrello» da main');
  assert.strictEqual(fs.readFileSync(path.join(wt, 'b.js'), 'utf8'), 'const b = 3;\n', 'le modifiche del ramo principale ci sono');
  assert.strictEqual(fs.readFileSync(path.join(wt, 'a.js'), 'utf8'), 'const a = 2; // task\n', 'quelle della task restano');
  assert.strictEqual(await G.behindCount(wt, 'main'), 0);
  assert.strictEqual(sh(wt, 'branch', '--show-current'), t.branch);
  assert.deepStrictEqual({ head: sh(repo, 'rev-parse', 'HEAD'), status: sh(repo, 'status', '--porcelain'), branch: sh(repo, 'branch', '--show-current') }, mainBefore, 'la cartella principale non si tocca');
  // punto di ripristino preso prima, con il contenuto di prima
  const cps = await CP.list(wt, t.id);
  assert.strictEqual(cps[0].reason, 'before-update');
  assert.strictEqual(cps[0].tree, before.tree);
  assert.strictEqual(r.checkpoint, cps[0].n);
  const reg = await M.loadRegistry(repo);
  const x = reg.tasks.find(y => y.id === t.id);
  assert.strictEqual(x.lastUpdate.commit, sh(wt, 'rev-parse', 'HEAD'));
  assert.strictEqual(x.lastUpdate.before, own);
  assert.ok((await S.readEvents(repo)).some(e => e.type === 'updated' && e.task === t.id && /Aggiornata da main: 2 commit/.test(e.text)));
  // già aggiornata: niente da fare
  assert.deepStrictEqual(await UB.updateFromBase(repo, t.id), { upToDate: true, base: 'main', behind: 0 });
});

test('dopo l\'aggiornamento i test vanno rifatti: l\'esito di prima è del codice di prima', async () => {
  const { repo, wt, t } = await setup({ ahead: 1 });
  const su = [{ name: 'Test', command: 'node t.js', enabled: true, onDemand: false }];
  const runs = [{ ok: true, at: Date.now(), ms: 10, suite: 'Test', command: 'node t.js', config: S.suiteKey(su[0]), tree: await G.contentTree(wt), artifacts: [], sourceChanged: [] }];
  assert.strictEqual((await M.taskTestState(wt, su, runs)).state, 'fresh');
  await UB.updateFromBase(repo, t.id);
  const st = await M.taskTestState(wt, su, runs);
  assert.strictEqual(st.state, 'stale');
  assert.strictEqual(st.suites[0].why, 'code');
});

test('conflitto: niente cambia (né file, né indice, né ramo), nessun punto di ripristino; i file in conflitto, una volta ciascuno', async () => {
  const { repo, wt, t } = await setup({ ahead: 2, conflict: true });
  write(wt, 'nota.txt', 'non ancora in un commit\n'); // anche con modifiche in corso: niente si tocca
  const before = await state(wt);
  const r = await UB.updateFromBase(repo, t.id, { commitDirty: true });
  assert.deepStrictEqual(r.conflicts, ['a.js']);
  assert.strictEqual(r.behind, 2);
  assert.deepStrictEqual(await state(wt), before, 'la cartella esattamente com\'era');
  assert.strictEqual(midway(wt), false, 'nessuna unione a metà');
  assert.deepStrictEqual(await CP.list(wt, t.id), [], 'nessun punto: non è cambiato niente');
});

test('conflitto scoperto solo dall\'unione vera (la prova diceva pulito): annullata, il commit delle modifiche tolto, cartella identica', async () => {
  const { repo, wt, t } = await setup({ ahead: 1, conflict: true });
  write(wt, 'nota.txt', 'non ancora in un commit\n');
  const before = await state(wt);
  const orig = G.simulateMerge;
  G.simulateMerge = async () => ({ clean: true, tree: null, conflicts: [] });
  let r;
  try { r = await UB.updateFromBase(repo, t.id, { commitDirty: true }); } finally { G.simulateMerge = orig; }
  assert.deepStrictEqual(r.conflicts, ['a.js']);
  assert.deepStrictEqual(await state(wt), before, 'HEAD, contenuto e stato di git come prima (nota.txt di nuovo non in un commit)');
  assert.strictEqual(midway(wt), false);
});

test('conflitto su file con accenti e simboli nel nome: elencati come sono, sia dalla prova sia dall\'unione vera', async () => {
  const names = ['prezzi/café ü.js', 'sconto €.js'];
  const { repo, wt, t } = await setup({ ahead: 1 });
  commit(repo, Object.fromEntries(names.map(n => [n, 'base\n'])), 'nomi');
  sh(wt, 'merge', '-q', 'main');
  commit(wt, Object.fromEntries(names.map(n => [n, 'task\n'])), 'task');
  commit(repo, Object.fromEntries(names.map(n => [n, 'main\n'])), 'main');
  const r = await UB.updateFromBase(repo, t.id);
  assert.deepStrictEqual(r.conflicts.slice().sort(), names.slice().sort());
  assert.ok(UB.handoffMessage(r).includes('prezzi/café ü.js'), 'il messaggio per l\'agente nomina il file vero');
  const before = await state(wt);
  const orig = G.simulateMerge;
  G.simulateMerge = async () => ({ clean: true, tree: null, conflicts: [] });
  let r2;
  try { r2 = await UB.updateFromBase(repo, t.id); } finally { G.simulateMerge = orig; }
  assert.deepStrictEqual(r2.conflicts.slice().sort(), names.slice().sort());
  assert.deepStrictEqual(await state(wt), before);
});

test('rifiuti: agente al lavoro, test in corso, unione nel ramo principale, task occupata; niente cambia', async () => {
  const { repo, wt, t } = await setup({ ahead: 1 });
  const before = await state(wt);
  const working = CP.agentWorking({ title: t.title, st: 'run' }, true);
  assert.ok(working);
  await assert.rejects(UB.updateFromBase(repo, t.id, { working }), e => e instanceof A.UserError && /sta lavorando adesso/.test(e.message));
  const cases = [[`test-${t.id}`, /Sono in corso i test di «Sconti sul carrello»/], ['merge', /in corso un'unione o un annullamento nel ramo principale/], [`task-${t.id}`, /è occupata/]];
  for (const [key, re] of cases) {
    const c = await M.claimBusy(repo, key, 'prova');
    assert.ok(c.ok);
    try { await assert.rejects(UB.updateFromBase(repo, t.id), e => e instanceof A.UserError && re.test(e.message), key); } finally { c.release(); }
  }
  assert.deepStrictEqual(await state(wt), before);
  assert.deepStrictEqual(await CP.list(wt, t.id), []);
  // e mentre si aggiorna, i test della task non partono (stessa esclusione dell'unione)
  const own = await M.claimBusy(repo, `task-${t.id}`, 'aggiornamento');
  try { assert.strictEqual((await M.claimBusy(repo, `test-${t.id}`, 'test')).ok, false); } finally { own.release(); }
});

test('modifiche non in un commit: rifiuto chiaro senza toccare niente; con il consenso diventano un commit e restano tutte', async () => {
  const { repo, wt, t } = await setup({ ahead: 2 });
  write(wt, 'a.js', 'const a = 3; // in corso\n');
  write(wt, 'nuovo.js', 'nuovo file\n');
  const before = await state(wt);
  await assert.rejects(UB.updateFromBase(repo, t.id), e => e instanceof A.UserError && e.dirty === true && /modifiche non ancora in un commit/.test(e.message));
  assert.deepStrictEqual(await state(wt), before);
  const r = await UB.updateFromBase(repo, t.id, { commitDirty: true });
  assert.strictEqual(r.committedDirty, true);
  assert.strictEqual(fs.readFileSync(path.join(wt, 'a.js'), 'utf8'), 'const a = 3; // in corso\n');
  assert.strictEqual(fs.readFileSync(path.join(wt, 'nuovo.js'), 'utf8'), 'nuovo file\n');
  assert.strictEqual(fs.readFileSync(path.join(wt, 'b.js'), 'utf8'), 'const b = 3;\n');
  assert.strictEqual(sh(wt, 'status', '--porcelain'), '', 'tutto in commit');
  assert.match(sh(wt, 'log', '-2', '--format=%s'), /Lavoro in corso di «Sconti sul carrello», salvato prima dell'aggiornamento da main/);
  // il punto di ripristino ha il contenuto di prima, modifiche in corso comprese
  assert.strictEqual((await CP.list(wt, t.id))[0].tree, before.tree);
});

test('annulla l\'aggiornamento: ramo alla cima di prima e file come prima (anche le modifiche che non erano in un commit)', async () => {
  const { repo, wt, t } = await setup({ ahead: 2 });
  write(wt, 'a.js', 'const a = 3; // in corso\n');
  const before = await state(wt);
  await UB.updateFromBase(repo, t.id, { commitDirty: true });
  const r = await UB.undoUpdate(repo, t.id);
  assert.strictEqual(r.exact, true);
  const now = await state(wt);
  assert.strictEqual(now.head, before.head);
  assert.strictEqual(now.tree, before.tree);
  assert.strictEqual(fs.readFileSync(path.join(wt, 'b.js'), 'utf8'), 'const b = 1;\n');
  assert.strictEqual(await G.behindCount(wt, 'main'), 2);
  assert.strictEqual((await M.loadRegistry(repo)).tasks.find(x => x.id === t.id).lastUpdate, undefined);
  await assert.rejects(UB.undoUpdate(repo, t.id), /non ha un aggiornamento da annullare/);
  // dopo un aggiornamento il ramo va avanti: non si annulla
  await UB.updateFromBase(repo, t.id, { commitDirty: true });
  commit(wt, { 'c.js': 'dopo\n' }, 'dopo l\'aggiornamento');
  await assert.rejects(UB.undoUpdate(repo, t.id), /è andato avanti: non lo annullo/);
});

test('i registri di Maat arrivati con il ramo principale non diventano quello della task', async () => {
  const { repo, wt, t } = await setup({ ahead: 0 });
  commit(repo, { '.maat/2026-01-01-altra-task.md': '# Registro di un\'altra task\n' }, 'unione di un\'altra task');
  await UB.updateFromBase(repo, t.id);
  assert.ok(fs.existsSync(path.join(wt, '.maat', '2026-01-01-altra-task.md')));
  const x = (await M.loadRegistry(repo)).tasks.find(y => y.id === t.id);
  assert.ok(x.preRecords.includes('2026-01-01-altra-task.md'));
  const p = await M.collectProject(repo, { simulateMerges: false });
  assert.strictEqual(p.tasks.find(y => y.id === t.id).record, null);
});

test('il messaggio per l\'agente: una riga, l\'unione (non un rebase) del ramo giusto, i file in conflitto una volta ciascuno', () => {
  const m = UB.handoffMessage({ base: 'main', behind: 3, files: ['a.js', 'b/c.py', 'a.js'] });
  assert.doesNotMatch(m, /\n/);
  assert.match(m, /git merge main/);
  assert.match(m, /avanti di 3 commit/);
  assert.match(m, /non un rebase/);
  assert.match(m, /conflitti in: a\.js, b\/c\.py\./);
  assert.match(m, /salva in un commit le modifiche in corso/);
  assert.match(m, /rifai i test/);
});

// ---------- lato VS Code: conferme e conflitti affidati all'agente ----------
function host(answers) {
  const said = [], toasts = [], shown = [];
  const ask = async (msg, o, ...rest) => { shown.push({ msg, items: [o, ...rest].filter(x => typeof x === 'string') }); return answers.shift(); };
  const vscode = { window: { showWarningMessage: ask, showInformationMessage: ask, showQuickPick: async items => { shown.push({ msg: 'pick', items }); return answers.shift(); } } };
  const h = UBH.create({ vscode, post: m => toasts.push(m.text), busy: async (txt, fn) => fn(), alive: () => null, findTask: () => ({}), say: async (p, t, text) => { said.push(text); }, showError: e => { throw e; } });
  return { h, said, toasts, shown };
}

test('conflitto dal pannello: «Affida all\'agente» manda il messaggio con i file; «Lascia com\'è» no', async () => {
  const { repo, t } = await setup({ ahead: 1, conflict: true });
  const p = { repo, base: 'main' };
  let H = host(['Affida all\'agente']);
  await H.h.run(p, t);
  assert.match(H.shown[0].msg, /^Aggiornare «Sconti sul carrello» da main va in conflitto in a\.js\. Non ho cambiato niente\./);
  assert.deepStrictEqual(H.shown[0].items, ['Affida all\'agente', 'Lascia com\'è']);
  assert.strictEqual(H.said.length, 1);
  assert.match(H.said[0], /git merge main/);
  assert.match(H.said[0], /conflitti in: a\.js\./);
  H = host(['Lascia com\'è']);
  await H.h.run(p, t);
  assert.deepStrictEqual(H.said, []);
});

test('modifiche in corso dal pannello: chiede, e con «Salva in un commit e aggiorna» aggiorna; poi offre l\'annullamento', async () => {
  const { repo, wt, t } = await setup({ ahead: 1 });
  write(wt, 'a.js', 'in corso\n');
  let H = host([undefined]);
  assert.strictEqual(await H.h.run({ repo, base: 'main' }, t), undefined);
  assert.match(H.shown[0].msg, /modifiche non ancora in un commit/);
  assert.strictEqual(await G.behindCount(wt, 'main'), 1, 'senza consenso niente');
  H = host(['Salva in un commit e aggiorna', undefined]);
  const r = await H.h.run({ repo, base: 'main' }, t);
  assert.strictEqual(r.behind, 1);
  assert.strictEqual(await G.behindCount(wt, 'main'), 0);
  assert.match(H.shown[1].msg, /aggiornata da main: 1 commit portati dentro\. I test vanno rifatti/);
  assert.deepStrictEqual(H.shown[1].items, ['Annulla l\'aggiornamento']);
  // agente al lavoro: rifiuto, niente cambia
  const t2 = { ...t, st: 'run' };
  const H2 = UBH.create({ vscode: { window: {} }, post() {}, busy: async (x, fn) => fn(), alive: () => ({}), findTask: () => ({ t: t2 }), say: async () => {}, showError() {} });
  commit(repo, { 'b.js': 'ancora\n' }, 'main ancora');
  await assert.rejects(H2.run({ repo, base: 'main' }, t2), /sta lavorando adesso/);
  assert.strictEqual(await G.behindCount(wt, 'main'), 1);
});

// ---------- pannello: il riquadro nel dettaglio, la riga fra le cose da fare, il tasto u ----------
function panel() {
  const ROOT = path.join(__dirname, '..');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ids = {}, on = {}, win = {};
  const el = (extra = {}) => new Proxy({ dataset: {}, innerHTML: '', textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, closest: () => null, querySelector: () => null, querySelectorAll: () => [], ...extra }, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()) });
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return (type, fn) => { (on[type] = on[type] || []).push(fn); };
    if (k === 'getElementById') return id => (ids[id] = ids[id] || el({ id }));
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
    if (k === 'createElement') return () => el();
    if (k === 'hidden') return false;
    return any();
  } });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { (win[type] = win[type] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1200, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  const run = expr => { const v = vm.runInContext(expr, ctx); return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; };
  return {
    run, ids,
    model: d => win.message.forEach(fn => fn({ data: { type: 'model', data: d } })),
    key: key => (on.keydown || []).forEach(fn => fn({ key, target: { tagName: 'BODY' }, preventDefault() {}, stopPropagation() {} })),
    sent: () => run('(window.__sent || []).filter(m => m.type === "action").map(m => m.action + ":" + m.id)'),
  };
}
const T = (id, st, x = {}) => ({ id, title: `Task ${id}`, st, at: 1, percent: 40, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: `/r/negozio/.wt/${id}`, base: 'main', ...x });
const fixture = () => ({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 40, links: [], events: [], env: [], order: [], drafts: [], sim: {},
  tasks: [T('a', 'done', { behind: 5 }), T('b', 'run', { behind: 1 }), T('c', 'done', { behind: 0, lastUpdate: { at: Date.now() - 60000, base: 'main' } }), T('g', 'merged', { behind: 0 })] }] });

test('pannello: «main è avanti di N commit» con «Aggiorna da main» nel dettaglio e fra le cose da fare (stessi conti del numero sull\'icona); u e ? ', () => {
  const P = panel();
  const D = fixture();
  P.model(D);
  const html = P.run("selProject = '/r/negozio'; selTask = 'a'; view = 'flow'; dtab = 'summary'; detailView()");
  assert.match(html, /main è avanti di 5 commit/);
  assert.match(html, /data-act="updateBase" data-id="a"/);
  assert.match(P.run("selTask = 'b'; detailView()"), /main è avanti di 1 commit/, 'singolare; anche per una task al lavoro');
  const c = P.run("selTask = 'c'; detailView()");
  assert.doesNotMatch(c, /data-act="updateBase"/, 'aggiornata: niente pulsante');
  assert.match(c, /data-act="undoUpdate" data-id="c"/, 'appena aggiornata: si può annullare');
  // fra le cose da fare: solo la pronta indietro, con l'azione
  const items = P.run('inboxItems().filter(x => x.kind === "behind").map(x => ({ task: x.task, act: x.act, btn: x.btn, text: x.text }))');
  assert.deepStrictEqual(items, [{ task: 'a', act: 'updateBase', btn: 'Aggiorna da main', text: 'main è avanti di 5 commit: aggiornala prima di unirla' }]);
  assert.strictEqual(P.run('window.MaatAttn.items(projects()).length'), P.run('inboxItems().length'), 'stessi elementi del numero sull\'icona');
  assert.strictEqual(require('../lib/attention').badgeCount(D.projects), P.run('inboxItems().length'));
  assert.strictEqual(P.run('window.MaatAttn.bucketOf({ kind: "behind" })'), 'merge');
  // u sulla task scelta; non su una unita
  P.run("selTask = 'b'");
  P.key('u');
  assert.deepStrictEqual(P.sent().slice(-1), ['updateBase:b']);
  const n = P.sent().length;
  P.run("selTask = 'g'"); P.key('u');
  assert.strictEqual(P.sent().length, n, 'unita: niente');
  P.run('helpKeys()');
  assert.match(P.ids.modal.innerHTML, /<kbd>u<\/kbd><\/td><td>Aggiorna la task scelta dal ramo principale/);
});

// ---------- nell'estensione: l'azione del pannello, il comando, l'impostazione ----------
test('estensione: l\'azione «updateBase» aggiorna e il modello si rinfresca; comando e impostazione dichiarati, con i titoli', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.ok(pkg.contributes.commands.some(c => c.command === 'maatStudio.updateFromBase' && c.title === '%command.updateFromBase%'));
  assert.deepStrictEqual(pkg.contributes.configuration.properties['maatStudio.targetedTests'], { type: 'boolean', default: true, description: '%config.targetedTests.description%' });
  for (const f of ['package.nls.json', 'package.nls.it.json']) {
    const n = JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
    assert.ok(n['command.updateFromBase'] && n['config.targetedTests.description'], f);
  }
  const Module = require('module');
  const { fakeVscode } = require('./helpers');
  const { repo, wt, t } = await setup({ ahead: 2 });
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    assert.strictEqual(typeof f.vscode._cmds['maatStudio.updateFromBase'], 'function');
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    const task = () => f.posted.filter(m => m.type === 'model').pop().data.projects[0].tasks.find(x => x.id === t.id);
    assert.strictEqual(task().behind, 2);
    answers.push(undefined); // la notifica «aggiornata», con «Annulla l'aggiornamento»
    await f.send({ type: 'action', action: 'updateBase', project: repo, id: t.id });
    assert.strictEqual(await G.behindCount(wt, 'main'), 0);
    assert.strictEqual(task().behind, 0, 'il modello si è rinfrescato');
    assert.ok(task().lastUpdate && task().lastUpdate.base === 'main');
    assert.ok(f.shown.some(m => /^«Sconti sul carrello» aggiornata da main: 2 commit portati dentro/.test(m)), f.shown.join('\n'));
    await f.send({ type: 'action', action: 'undoUpdate', project: repo, id: t.id });
    assert.strictEqual(await G.behindCount(wt, 'main'), 2);
    assert.ok(f.posted.some(m => m.type === 'toast' && /annullato: ramo e file come prima/.test(m.text)));
  } finally { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; }
});
