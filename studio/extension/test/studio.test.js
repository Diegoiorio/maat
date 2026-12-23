'use strict';
require('./lang-it');
// Bozze, risposte, cronologia, test e dati nuovi del modello, su repository git veri in una cartella temporanea.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const M = require('../lib/model');
const A = require('../lib/actions');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-st-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'uno\ndue\ntre\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}

test('percentuale: fasi, punti del piano, valore di Claude dentro i limiti della fase', () => {
  const p = (st, at, status) => M.percent({ st, at, status });
  assert.strictEqual(p('merged', 4), 100);
  assert.strictEqual(p('done', 4), 100);
  assert.strictEqual(p('block', 0), 0);
  assert.strictEqual(p('run', 0, {}), 4);
  assert.strictEqual(p('run', 1, { todo: [{ text: 'a', done: true }, { text: 'b', done: false }] }), 38);
  assert.strictEqual(p('run', 1, { progress: 99 }), 60, 'non oltre la fine della fase');
  assert.strictEqual(p('run', 2, { progress: 10 }), 60, 'non prima dell\'inizio della fase');
  assert.ok(p('run', 4, { progress: 100 }) <= 99, 'mai 100 finché non è fatta');
  assert.strictEqual(M.projectPercent([]), null);
});

test('tempo per fase dalla cronologia', () => {
  const t0 = 1_000_000;
  const ev = [{ type: 'status', step: 'plan', state: 'running', at: t0 }, { type: 'status', step: 'plan', state: 'waiting', at: t0 + 60000 }, { type: 'status', step: 'code', state: 'running', at: t0 + 120000 }];
  assert.deepStrictEqual(M.phaseTimes(ev, t0 + 300000), [120000, 180000, 0, 0, 0]);
});

test('task da una specifica: file fuori da git, argomenti di Claude, righe e commit nel modello', async () => {
  const { repo } = fixture();
  const spec = '# Esporta CSV\n\n## Criteri di accettazione\n\n- [ ] una riga per ordine\n';
  const t = await A.createTask(repo, { request: spec, title: 'Esporta CSV', spec: true, depth: 'deep' });
  assert.ok(fs.existsSync(path.join(t.worktree, '.maat', 'studio', 'spec.md')));
  assert.strictEqual(M.readStatus(t.worktree).depth, 'deep');
  assert.deepStrictEqual(A.claudeArgs({ ...t }), ['/maat:change .maat/studio/spec.md']);
  assert.deepStrictEqual(A.claudeArgs({ ...t, mode: 'free' }), ['Leggi la specifica in .maat/studio/spec.md e realizzala.']);
  assert.deepStrictEqual(A.claudeArgs({ mode: 'change', request: 'Fai x' }), ['/maat:change Fai x']);
  fs.writeFileSync(path.join(t.worktree, '.maat', 'studio', 'answers.md'), '# Risposte\n');
  assert.strictEqual(sh(t.worktree, 'status', '--porcelain'), '', 'spec e risposte non compaiono in git status');

  fs.writeFileSync(path.join(t.worktree, 'src', 'a.ts'), 'uno\nDUE\ntre\nquattro\n');
  sh(t.worktree, 'commit', '-qam', 'prima parte');
  fs.writeFileSync(path.join(t.worktree, 'src', 'csv.ts'), 'a\nb\nc\n');
  fs.writeFileSync(path.join(t.worktree, '.maat', 'status.json'), JSON.stringify({ step: 'code', state: 'running', now: 'Scrivo i test', todo: [{ text: 'parser', done: true }, { text: 'test', done: false }], tests: { passed: 3, failed: 1, note: 'un caso limite' }, questions: [{ text: 'Separatore?', options: ['Virgola'] }] }));
  await S.logEvent(repo, { type: 'status', task: t.id, step: 'plan', state: 'running' });
  const p = await M.collectProject(repo, { alive: new Set([t.id]) });
  const x = p.tasks[0];
  assert.strictEqual(x.hasSpec, true);
  assert.strictEqual(x.spec, spec);
  assert.strictEqual(x.now, 'Scrivo i test');
  assert.strictEqual(x.percent, 38);
  assert.strictEqual(p.percent, 38);
  assert.deepStrictEqual(x.tests, { passed: 3, failed: 1, note: 'un caso limite' });
  assert.strictEqual(x.questions[0].text, 'Separatore?');
  const fa = x.files.find(f => f.file === 'src/a.ts'), fc = x.files.find(f => f.file === 'src/csv.ts');
  assert.deepStrictEqual([fa.add, fa.del], [2, 1]);
  assert.deepStrictEqual([fc.add, fc.del], [3, 0], 'file nuovo non ancora in git: tutte le righe aggiunte');
  assert.deepStrictEqual([x.adds, x.dels], [5, 1]);
  assert.strictEqual(x.commits.length, 1);
  assert.strictEqual(x.commits[0].subject, 'prima parte');
  assert.strictEqual(x.events.filter(e => e.type === 'created').length, 1, 'creazione nella cronologia');
  assert.strictEqual(x.events.filter(e => e.type === 'status').length, 1);

  // un aggiornamento leggero riprende righe e commit dal precedente
  const p2 = await M.collectProject(repo, { alive: new Set([t.id]), simulateMerges: false, prev: p });
  assert.deepStrictEqual(p2.tasks[0].commits, x.commits);
  assert.strictEqual(p2.tasks[0].files.find(f => f.file === 'src/a.ts').add, 2);
  assert.deepStrictEqual(x.outOfPlan, [], 'senza elenco di file nel piano non si dice niente');

  // il piano elenca csv.ts: a.ts, cambiato, è fuori dal piano
  fs.writeFileSync(path.join(t.worktree, '.maat', 'status.json'), JSON.stringify({ step: 'code', state: 'running', files: ['src/csv.ts', 'docs/'] }));
  const p3 = await M.collectProject(repo, { alive: new Set([t.id]) });
  assert.deepStrictEqual(p3.tasks[0].outOfPlan, ['src/a.ts']);
});

test('file fuori dal piano: cartelle, barre rovesciate, file previsti e .maat esclusi', () => {
  const F = (...l) => l.map(f => typeof f === 'string' ? { file: f } : f);
  assert.deepStrictEqual(M.outOfPlan(F('src/a.ts', 'src/b.ts'), ['src/a.ts']), ['src/b.ts']);
  assert.deepStrictEqual(M.outOfPlan(F('src/cart/x.ts', 'src/cartella.ts'), ['src/cart/']), ['src/cartella.ts'], 'la cartella vale solo con la barra');
  assert.deepStrictEqual(M.outOfPlan(F('src/a.ts'), ['src/a']), ['src/a.ts'], 'senza barra non è un prefisso');
  assert.deepStrictEqual(M.outOfPlan(F('src/a.ts'), ['./src\\a.ts']), [], 'percorso scritto alla Windows o con ./');
  assert.deepStrictEqual(M.outOfPlan(F({ file: 'docs/x.md', planned: true }, '.maat/status.json'), ['src/a.ts']), []);
  assert.deepStrictEqual(M.outOfPlan(F('a'), []), []);
  assert.deepStrictEqual(M.outOfPlan(F('a'), 'non è un elenco'), []);
  assert.deepStrictEqual(M.outOfPlan(F('a'), [null, 3, ' ']), [], 'voci non valide: come senza piano');
});

test('bozze: salvataggio, stati dalla sessione di Claude, risposte scritte e stato rimesso al lavoro', async () => {
  const { repo } = fixture();
  await M.ensureExcluded(repo);
  const d = await S.saveDraft(repo, { kind: 'guided', fields: { title: 'Coupon' } });
  assert.ok(d.id && d.created && d.updated);
  assert.strictEqual((await S.listDrafts(repo)).length, 1);
  let st = S.draftState(repo, d, false);
  assert.strictEqual(st.st, 'draft');

  const d2 = await S.saveDraft(repo, { ...d, session: true });
  const dir = S.draftWorkDir(repo, d.id);
  fs.mkdirSync(dir, { recursive: true });
  S.writeJson(path.join(dir, 'status.json'), { step: 'read', state: 'running' });
  assert.strictEqual(S.draftState(repo, d2, true).st, 'run');
  assert.strictEqual(S.draftState(repo, d2, false).st, 'stop', 'sessione chiusa mentre lavora');
  S.writeJson(path.join(dir, 'status.json'), { step: 'questions', state: 'waiting', questions: [{ id: 'a', text: 'Per tutti i clienti?' }] });
  st = S.draftState(repo, d2, true);
  assert.strictEqual(st.st, 'you');

  const rel = S.writeAnswers({ answersPath: path.join(dir, 'answers.md'), statusPath: path.join(dir, 'status.json'), cwd: repo, md: '# Risposte\n' });
  assert.strictEqual(rel, `.maat/studio/drafts/${d.id}/answers.md`);
  const after = S.readJson(path.join(dir, 'status.json'));
  assert.strictEqual(after.state, 'running');
  assert.strictEqual(after.questions, undefined, 'le domande risposte non si ripresentano');

  fs.writeFileSync(path.join(dir, 'spec.md'), '# Coupon\n');
  S.writeJson(path.join(dir, 'status.json'), { step: 'done', state: 'done' });
  assert.strictEqual(S.draftState(repo, d2, false).st, 'ready');
  assert.strictEqual(S.draftState(repo, { ...d2, taskId: 'tx' }, false).st, 'task');
  assert.strictEqual(sh(repo, 'status', '--porcelain'), '', 'le bozze non compaiono in git status');

  const p = await M.collectProject(repo, {});
  assert.strictEqual(p.drafts.length, 1);
  assert.strictEqual(p.drafts[0].st, 'ready');
  await S.deleteDraft(repo, d.id, repo);
  assert.ok(!fs.existsSync(dir));
  assert.strictEqual((await S.listDrafts(repo)).length, 0);
});

test('comando dei test: riconosciuto, eseguito, esito e coda dell\'uscita', async () => {
  const { root } = fixture();
  const dir = path.join(root, 'p');
  fs.mkdirSync(dir);
  assert.strictEqual(S.detectTestCommand(dir), null);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.strictEqual(S.detectTestCommand(dir), null, 'lo script di default di npm non conta');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.strictEqual(S.detectTestCommand(dir), 'npm test');
  fs.writeFileSync(path.join(dir, 'yarn.lock'), '');
  assert.strictEqual(S.detectTestCommand(dir), 'yarn test');
  const py = path.join(root, 'py'); fs.mkdirSync(path.join(py, 'tests'), { recursive: true }); fs.writeFileSync(path.join(py, 'tests', 'test_x.py'), '');
  assert.strictEqual(S.detectTestCommand(py), 'python -m pytest -q');

  // Scelta guidata: candidati con il motivo, anche nelle sottocartelle (monorepo), senza node_modules.
  const mono = path.join(root, 'mono');
  fs.mkdirSync(path.join(mono, 'modules', 'api', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(mono, 'modules', 'api', 'run_tests.sh'), '');
  fs.writeFileSync(path.join(mono, 'modules', 'api', 'tests', 'test_a.py'), '');
  fs.mkdirSync(path.join(mono, 'node_modules', 'x'), { recursive: true });
  fs.mkdirSync(path.join(mono, 'modules', 'web'), { recursive: true });
  fs.writeFileSync(path.join(mono, 'modules', 'web', 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', 'test:e2e': 'playwright test' } }));
  fs.writeFileSync(path.join(mono, 'node_modules', 'x', 'package.json'), JSON.stringify({ scripts: { test: 'x' } }));
  fs.writeFileSync(path.join(mono, 'Makefile'), 'build:\n\techo\ntest:\n\techo ok\n');
  assert.strictEqual(S.detectTestCommand(mono), 'make test', 'la radice: il Makefile con la regola test');
  const cs = S.testCandidates(mono), cmds = cs.map(c => c.cmd);
  assert.deepStrictEqual(cmds, ['make test', 'cd modules/api && bash run_tests.sh', 'cd modules/api && python -m pytest -q', 'npm --prefix modules/web test', 'npm --prefix modules/web run test:e2e']);
  assert.ok(cs.every(c => c.why && c.why.length > 5), 'ogni candidato dice perché');
  assert.match(cs[3].why, /vitest run/);
  assert.ok(!cmds.some(c => c.includes('node_modules')), 'node_modules non si guarda');
  fs.writeFileSync(path.join(mono, 'platformio.ini'), '');
  assert.ok(S.testCandidates(mono).some(c => c.cmd === 'pio test -e native'), 'Arduino/PlatformIO');

  const ok = await S.runCommand(dir, 'node -e "console.log(\'3 passed\')"');
  assert.strictEqual(ok.ok, true);
  assert.match(ok.tail, /3 passed/);
  const ko = await S.runCommand(dir, 'node -e "console.error(\'boom\'); process.exit(3)"');
  assert.strictEqual(ko.ok, false);
  assert.strictEqual(ko.code, 3);
  assert.match(ko.tail, /boom/);
});

test('impostazioni e cronologia per progetto, nella cartella git comune', async () => {
  const { repo } = fixture();
  await S.saveSettings(repo, { testCommand: 'make test' });
  assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'make test' });
  const p = await M.collectProject(repo, {});
  assert.strictEqual(p.testCommand, 'make test');
  assert.strictEqual(p.testCommandAuto, false);
  await S.logEvent(repo, { type: 'x', text: 'uno' });
  fs.appendFileSync(path.join(await S.home(repo), 'activity.jsonl'), 'riga rotta\n');
  await S.logEvent(repo, { type: 'x', text: 'due' });
  assert.deepStrictEqual((await S.readEvents(repo)).map(e => e.text), ['uno', 'due']);
  assert.strictEqual(sh(repo, 'status', '--porcelain'), '');
});

test('esclusione da git: anche con un file exclude già scritto dalla versione precedente', async () => {
  const { repo } = fixture();
  const ex = path.join(repo, '.git', 'info', 'exclude');
  fs.writeFileSync(ex, '# Maat Studio\n.maat/status.json\n');
  await M.ensureExcluded(repo);
  await M.ensureExcluded(repo);
  const t = fs.readFileSync(ex, 'utf8');
  assert.strictEqual(t, '# Maat Studio\n.maat/status.json\n.maat/studio/\n');
});

test('registro di un\'altra task entrato in git: la task nuova non risulta fatta', async () => {
  const { repo } = fixture();
  const t1 = await A.createTask(repo, { request: 'Esporta CSV' });
  // /maat:change scrive il registro e lo stato «done»; l'unione porta il registro in main
  fs.writeFileSync(path.join(t1.worktree, '.maat', '2026-12-01-esporta-csv.md'), '# Registro\n');
  fs.writeFileSync(path.join(t1.worktree, 'csv.ts'), 'x\n');
  A.writeStatus(t1.worktree, { step: 'done', state: 'done' });
  await A.mergeTask(repo, t1.id);
  assert.ok(sh(repo, 'ls-files', '.maat').includes('2026-12-01-esporta-csv.md'), 'il registro è in git');
  const t2 = await A.createTask(repo, { request: 'Coupon una volta sola' });
  const p = await M.collectProject(repo, { alive: new Set([t2.id]), simulateMerges: false });
  const x = p.tasks.find(t => t.id === t2.id);
  assert.strictEqual(x.st, 'run', `la task nuova è al lavoro, non «${x.st}»`);
  assert.strictEqual(x.recordText, null, 'il registro vecchio non è il suo');
  // una task della 0.1 (senza elenco dei registri presenti) si regola su quelli in git
  const reg = await M.loadRegistry(repo); delete reg.tasks.find(t => t.id === t2.id).preRecords; await M.saveRegistry(repo, reg);
  const p2 = await M.collectProject(repo, { alive: new Set([t2.id]), simulateMerges: false });
  assert.strictEqual(p2.tasks.find(t => t.id === t2.id).st, 'run');
  // il suo registro, quando lo scrive, si vede
  fs.writeFileSync(path.join(t2.worktree, '.maat', '2026-12-02-coupon.md'), '# Coupon\n');
  A.writeStatus(t2.worktree, { step: 'done', state: 'done' });
  const p3 = await M.collectProject(repo, { alive: new Set(), simulateMerges: false });
  assert.match(p3.tasks.find(t => t.id === t2.id).recordText, /# Coupon/);
});

test('due task in attesa con lo stesso titolo: rami diversi, partono entrambe', async () => {
  const { repo } = fixture();
  const dep = await A.createTask(repo, { request: 'Prima questa' });
  const w1 = await A.createTask(repo, { request: 'Coupon', waitForId: dep.id });
  const w2 = await A.createTask(repo, { request: 'Coupon', waitForId: dep.id });
  assert.notStrictEqual(w1.branch, w2.branch, 'il ramo promesso a una task in attesa non si riusa');
  // un ramo con lo stesso nome nato nel frattempo fuori da Maat Studio
  sh(repo, 'branch', w1.branch);
  fs.writeFileSync(path.join(dep.worktree, 'p.ts'), 'p\n');
  await A.mergeTask(repo, dep.id);
  const started = await A.startReady(repo);
  assert.strictEqual(started.length, 2, 'partono tutte e due');
  const reg = await M.loadRegistry(repo);
  const r1 = reg.tasks.find(t => t.id === w1.id), r2 = reg.tasks.find(t => t.id === w2.id);
  assert.ok(r1.worktree && r2.worktree && r1.branch !== r2.branch && r1.branch !== w1.branch);
  assert.deepStrictEqual(await A.startReady(repo), [], 'il giro dopo non riprova');
});

test('bozza con la specifica scritta ma sessione finita senza «done»: si può farne una task', () => {
  const { repo } = fixture();
  const d = { id: 'dx', session: true };
  const dir = S.draftWorkDir(repo, d.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'spec.md'), '# X\n');
  S.writeJson(path.join(dir, 'status.json'), { step: 'write', state: 'waiting' });
  assert.strictEqual(S.draftState(repo, d, true).st, 'you', 'con Claude ancora aperto aspetta la risposta');
  assert.strictEqual(S.draftState(repo, d, false).st, 'ready');
});

test('sessione dal trascritto: «adesso» dal diario, piano di Claude, sessione ferma', async () => {
  const { root, repo } = fixture();
  process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'cp');
  require('../lib/sessions')._reset();
  const t = await A.createTask(repo, { request: 'Coupon' });
  const dir = path.join(root, 'cp', t.worktree.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const line = (agoMin, content) => JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() - agoMin * 60000).toISOString(), message: { id: 'm' + agoMin, model: 'claude-opus-5-5', content, usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 0, output_tokens: 1 } } });
  fs.writeFileSync(path.join(dir, 's1.jsonl'), [
    line(3, [{ type: 'tool_use', name: 'TodoWrite', input: { todos: [{ content: 'Uno', status: 'completed' }, { content: 'Due', status: 'pending' }] } }]),
    line(2, [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(t.worktree, 'src', 'a.ts') } }]),
  ].join('\n') + '\n');
  A.writeStatus(t.worktree, { step: 'code', state: 'running' });
  let p = await M.collectProject(repo, { alive: new Set([t.id]), simulateMerges: false });
  let x = p.tasks[0];
  assert.strictEqual(x.now, 'Modifica src/a.ts', 'senza «now» nello stato, l\'ultima azione del diario');
  assert.deepStrictEqual(x.todo, [{ text: 'Uno', done: true }, { text: 'Due', done: false }], 'il piano di Claude se Maat non ne ha scritto uno');
  assert.strictEqual(x.idleMin, 0);
  // dieci minuti senza niente, mentre lo stato dice che lavora e il terminale è aperto
  fs.appendFileSync(path.join(dir, 's1.jsonl'), line(10, [{ type: 'text', text: 'x' }]) + '\n');
  require('../lib/sessions')._reset();
  const old = new Date(Date.now() - 10 * 60000);
  fs.writeFileSync(path.join(dir, 's1.jsonl'), line(12, [{ type: 'text', text: 'vecchio' }]) + '\n');
  fs.utimesSync(path.join(dir, 's1.jsonl'), old, old);
  p = await M.collectProject(repo, { alive: new Set([t.id]), simulateMerges: false });
  x = p.tasks[0];
  assert.ok(x.idleMin >= 11, `ferma da ${x.idleMin} min`);
  p = await M.collectProject(repo, { alive: new Set(), simulateMerges: false });
  assert.strictEqual(p.tasks[0].idleMin, 0, 'a terminale chiuso è «ferma», non «forse bloccata»');
  delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS;
});
