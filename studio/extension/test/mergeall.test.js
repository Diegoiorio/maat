'use strict';
require('./lang-it');
// Task fatte: i test partono da soli; «Unisci tutte» unisce in ordine e salta quelle con i test rossi.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('test automatici quando una task è fatta; Unisci tutte in ordine, saltando i test rossi', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ma-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "const r = require('fs').existsSync('rosso'); console.log(r ? '1 failed' : '1 passed'); process.exit(r ? 1 : 0);\n");
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  await S.saveSettings(repo, { testCommand: 'node t.js' });

  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    for (const r of ['Esporta CSV', 'Coupon', 'Rotta']) await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: r, mode: 'change', start: 'go' } });
    const tasks = () => last(f).projects[0].tasks;
    const byTitle = s => tasks().find(t => t.title === s);
    const files = { 'Esporta CSV': 'csv.js', Coupon: 'coupon.js', Rotta: 'rotta.js' };
    for (const [title, file] of Object.entries(files)) {
      const t = byTitle(title);
      fs.writeFileSync(path.join(t.worktree, file), `// ${title}\n`);
      if (title === 'Rotta') fs.writeFileSync(path.join(t.worktree, 'rosso'), 'x\n');
      S.writeJson(path.join(t.worktree, '.maat', 'status.json'), { step: 'code', state: 'running' });
    }
    await refresh();
    for (const title of Object.keys(files)) S.writeJson(path.join(byTitle(title).worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    // i test partono da soli, uno per task
    let runs = {};
    for (let i = 0; i < 200; i++) {
      runs = {};
      for (const ti of Object.keys(files)) runs[ti] = (await S.testRuns(repo, byTitle(ti).id)).slice(-1)[0];
      if (Object.values(runs).every(Boolean)) break;
      await sleep(50);
    }
    assert.strictEqual(runs['Esporta CSV'] && runs['Esporta CSV'].ok, true, 'test automatici verdi');
    assert.strictEqual(runs.Coupon && runs.Coupon.ok, true);
    assert.strictEqual(runs.Rotta && runs.Rotta.ok, false, 'test automatici rossi');
    await refresh();

    // Unisci tutte senza prova insieme: è una deroga esplicita (pulsante a parte, poi la conferma con l'avviso), poi
    // «Togli worktree e rami»
    answers.push({ match: /^Unire 2 task/, reply: 'Unisci senza prova insieme…' }, { match: /^Unire 2 task/, reply: 'Unisci tutte' }, { match: /^Unite: /, reply: 'Togli worktree e rami' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    const asks = f.buttons.filter(b => /^Unire 2 task/.test(b.msg)).map(b => b.items);
    assert.deepStrictEqual(asks, [['Prova insieme, poi unisci', 'Unisci senza prova insieme…'], ['Unisci tutte']], f.shown.join('\n'));
    assert.ok(f.shown.some(m => /DEROGA: unisci senza una prova insieme verde/.test(m)), f.shown.join('\n'));
    assert.ok((await S.readEvents(repo)).some(e => e.waiver && /Deroga: unione di 2 task senza prova insieme verde/.test(e.text)), 'la deroga resta nella cronologia');
    const log = sh(repo, 'log', '--format=%s', 'main');
    assert.match(log, /Maat: Esporta CSV/, `messaggi mostrati:\n${f.shown.join('\n')}`);
    assert.match(log, /Maat: Coupon/);
    assert.ok(!/Rotta/.test(log), 'la task con i test rossi non si unisce');
    assert.ok(fs.existsSync(path.join(repo, 'csv.js')) && fs.existsSync(path.join(repo, 'coupon.js')));
    assert.ok(f.shown.some(s => /Unire 2 task in main/.test(s)), f.shown.join('\n'));
    assert.ok(f.shown.some(s => /^Unite: .*«Esporta CSV» → main/.test(s)), 'l\'avviso dice dove si è unita ogni task');
    // «Togli worktree e rami» parte dall'avviso, che l'unione non aspetta più (il pulsante si libera subito)
    let left = [];
    for (let i = 0; i < 100; i++) { await refresh(); left = tasks().map(t => `${t.title}:${t.st}:${t.worktree ? 'wt' : '-'}`); if (!left.some(x => /merged:wt/.test(x))) break; await new Promise(r => setTimeout(r, 100)); }
    assert.deepStrictEqual(left.sort(), ['Coupon:merged:-', 'Esporta CSV:merged:-', 'Rotta:done:wt'].sort(), 'le unite perdono worktree e ramo ma restano annullabili, la rossa resta');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
