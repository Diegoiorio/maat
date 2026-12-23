'use strict';
require('./lang-it');
// «Prova insieme»: le task pronte unite in ordine in una cartella temporanea e i test lì. Trova le regressioni che
// nascono solo dall'unione (ognuna verde da sola, rosse insieme) senza toccare il ramo principale né le task.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const C = require('../lib/combine');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// test: rosso se ci sono entrambi i flag (le due task si pestano i piedi) o se manca la dipendenza in node_modules
const TEST = "const fs = require('fs'); const dep = fs.existsSync('node_modules/dep/ok.txt'); const both = fs.existsSync('a.flag') && fs.existsSync('b.flag'); const bad = !dep || both; console.log(bad ? '1 failed' : '1 passed'); if (!dep) console.log('manca node_modules'); process.exit(bad ? 1 : 0);\n";

function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cb-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), c);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  fs.mkdirSync(path.join(repo, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules', 'dep', 'ok.txt'), 'dipendenza\n');
  return { root, repo };
}
function task(root, repo, id, files) {
  const wt = path.join(root, `wt-${id}`);
  sh(repo, 'worktree', 'add', '-q', '-b', `maat/${id}`, wt, 'main');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(wt, f), c);
  return { id, title: id.toUpperCase(), worktree: wt };
}
const worktrees = repo => sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length;

test('verdi da sole, rosse insieme senza conflitti: la prova insieme lo trova; ramo principale, task e node_modules intatti', async () => {
  const { root, repo } = repoWith({ 't.js': TEST, '.gitignore': 'node_modules\n' });
  const a = task(root, repo, 'a', { 'a.flag': 'a\n' });
  const b = task(root, repo, 'b', { 'b.flag': 'b\n' });
  for (const t of [a, b]) fs.symlinkSync(path.join(repo, 'node_modules'), path.join(t.worktree, 'node_modules'), 'dir');
  for (const t of [a, b]) assert.doesNotThrow(() => execFileSync('node', ['t.js'], { cwd: t.worktree }), `«${t.id}» da sola è verde`);
  const head = sh(repo, 'rev-parse', 'main');
  const n = worktrees(repo);

  const r = await C.combineAndTest(repo, 'main', [a, b], 'node t.js');
  assert.strictEqual(r.ok, false, r.tail);
  assert.ok(!r.stoppedAt, 'nessun conflitto git');
  assert.strictEqual(r.failed, 1);
  assert.doesNotMatch(r.tail, /manca node_modules/, 'le dipendenze sono collegate nella cartella temporanea');
  assert.strictEqual(sh(repo, 'rev-parse', 'main'), head, 'il ramo principale non si muove');
  assert.strictEqual(worktrees(repo), n, 'la cartella temporanea è tolta');
  assert.ok(fs.existsSync(path.join(repo, 'node_modules', 'dep', 'ok.txt')), 'il node_modules vero non si cancella');
  assert.ok(fs.existsSync(path.join(a.worktree, 'a.flag')) && !fs.existsSync(path.join(a.worktree, 'b.flag')), 'le task non si toccano');
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b])).state, 'fresh');
  assert.strictEqual((await C.lastCombined(repo)).key, r.key, 'esito salvato');

  // una task cambia: l'esito decade; anche un ordine diverso è un'altra prova
  assert.strictEqual((await C.combinedState(repo, 'main', [b, a])).state, 'stale', 'ordine diverso');
  fs.writeFileSync(path.join(b.worktree, 'b.flag'), 'b2\n');
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b])).state, 'stale', 'contenuto cambiato');
  // il ramo principale si muove: decade
  fs.unlinkSync(path.join(b.worktree, 'b.flag'));
  fs.writeFileSync(path.join(b.worktree, 'b.txt'), 'b\n');
  const g = await C.combineAndTest(repo, 'main', [a, b], 'node t.js');
  assert.strictEqual(g.ok, true, g.tail);
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b])).state, 'fresh');
  fs.writeFileSync(path.join(repo, 'leggimi.md'), 'x\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'altro');
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b])).state, 'stale', 'ramo principale cambiato');
});

test('conflitto: si ferma alla task che non entra, senza eseguire i test', async () => {
  const { root, repo } = repoWith({ 't.js': TEST, 'prezzi.js': 'module.exports = 10;\n', '.gitignore': 'node_modules\n' });
  const a = task(root, repo, 'a', { 'prezzi.js': 'module.exports = 11;\n' });
  const b = task(root, repo, 'b', { 'prezzi.js': 'module.exports = 12;\n' });
  const n = worktrees(repo);
  const r = await C.combineAndTest(repo, 'main', [a, b], 'node -e "require(\'fs\').writeFileSync(\'eseguito\', \'x\')"');
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.stoppedAt, { id: 'b', title: 'B' });
  assert.deepStrictEqual(r.conflicts, ['prezzi.js']);
  assert.strictEqual(worktrees(repo), n, 'nessuna cartella temporanea');
  assert.ok(!fs.existsSync(path.join(repo, 'eseguito')), 'i test non partono');
});

test('Unisci tutte: propone «Prova insieme, poi unisci»; rosse insieme non unisce; dopo la correzione prova, unisce', async () => {
  const { repo } = repoWith({ 't.js': TEST, '.gitignore': 'node_modules\n' });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    for (const r of ['Uno', 'Due']) await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: r, mode: 'change', start: 'go' } });
    const byTitle = s => last(f).projects[0].tasks.find(t => t.title === s);
    const flag = { Uno: 'a.flag', Due: 'b.flag' };
    for (const ti of ['Uno', 'Due']) {
      const wt = byTitle(ti).worktree;
      fs.writeFileSync(path.join(wt, flag[ti]), `${ti}\n`);
      fs.symlinkSync(path.join(repo, 'node_modules'), path.join(wt, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
      S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'done', state: 'done' });
    }
    await refresh();
    for (const ti of ['Uno', 'Due']) await f.send({ type: 'action', action: 'runTests', project: repo, id: byTitle(ti).id });
    await refresh();
    assert.ok(['Uno', 'Due'].every(ti => byTitle(ti).testState === 'fresh'), 'verdi da sole');
    assert.strictEqual(last(f).projects[0].combined.ready, 2);
    assert.strictEqual(last(f).projects[0].combined.state, 'none');

    answers.push({ match: /^Unire 2 task/, reply: 'Prova insieme, poi unisci' }, { match: /^Insieme i test sono rossi/, reply: undefined });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    const offer = f.buttons.find(b => /^Unire 2 task/.test(b.msg));
    assert.deepStrictEqual(offer.items, ['Prova insieme, poi unisci', 'Unisci senza prova insieme…'], 'la prova insieme è la scelta predefinita; unire senza è una deroga a parte');
    assert.ok(f.shown.some(m => /^Insieme i test sono rossi/.test(m)), f.shown.join('\n'));
    assert.doesNotMatch(sh(repo, 'log', '--format=%s', 'main'), /Maat:/, 'rosse insieme: nessuna unione');
    assert.strictEqual(f.buttons.filter(b => /^Unire 2 task/.test(b.msg)).length, 1, 'rosse insieme: non chiede nemmeno di unire');
    await refresh();
    const cb = last(f).projects[0].combined;
    assert.strictEqual(cb.state, 'fresh');
    assert.strictEqual(cb.last.ok, false);
    assert.deepStrictEqual(cb.last.titles, ['Uno', 'Due']);

    // «Due» si corregge: la prova insieme decade; la si rifà e si unisce
    fs.unlinkSync(path.join(byTitle('Due').worktree, 'b.flag'));
    fs.writeFileSync(path.join(byTitle('Due').worktree, 'b.txt'), 'due\n');
    await refresh();
    assert.strictEqual(last(f).projects[0].combined.state, 'stale');
    f.buttons.length = 0; f.shown.length = 0;
    // prova insieme verde, poi alla conferma si annulla
    answers.push({ match: /^Unire 2 task/, reply: 'Prova insieme, poi unisci' }, { match: /^Unire 2 task/, reply: undefined });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    let asks = f.buttons.filter(b => /^Unire 2 task/.test(b.msg));
    assert.strictEqual(asks.length, 2, f.shown.join('\n'));
    assert.ok(f.shown.some(m => /La prova insieme è di un codice diverso: va rifatta/.test(m)), f.shown.join('\n'));
    assert.deepStrictEqual(asks[1].items, ['Unisci tutte'], 'dopo la prova verde non la ripropone');
    assert.doesNotMatch(sh(repo, 'log', '--format=%s', 'main'), /Maat:/, 'annullato: nessuna unione');
    // più tardi, stesso codice: la prova verde vale ancora, non si ripropone
    f.buttons.length = 0; f.shown.length = 0;
    answers.push({ match: /^Unire 2 task/, reply: 'Unisci tutte' }, { match: /^Unite in /, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    asks = f.buttons.filter(b => /^Unire 2 task/.test(b.msg));
    assert.deepStrictEqual(asks.map(b => b.items), [['Unisci tutte']], f.shown.join('\n'));
    assert.ok(f.shown.some(m => /Provate insieme: test verdi su questo codice/.test(m)), f.shown.join('\n'));
    const log = sh(repo, 'log', '--format=%s', 'main');
    assert.match(log, /Maat: Uno/); assert.match(log, /Maat: Due/);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
