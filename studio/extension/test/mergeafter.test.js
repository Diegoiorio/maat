'use strict';
require('./lang-it');
// «Unisci tutte» e le correttive (mergeAfter): una correttiva la cui task d'origine non si unisce prima nella stessa
// sequenza si salta con il motivo, come le task con i test rossi; le pronte dopo di lei si uniscono. Il pulsante del
// pannello non la conta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const A = require('../lib/actions');
const M = require('../lib/model');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('skipWaiting: la correttiva passa se la sua task d\'origine si unisce prima nella sequenza; altrimenti aspetta', () => {
  const a = { id: 'a', title: 'A' }, b = { id: 'b', title: 'B' };
  const f = { id: 'f', title: 'F', mergeAfterPending: [{ id: 'a', title: 'A', state: 'open' }] };
  const g = { id: 'g', title: 'G', mergeAfterPending: [{ id: 'x', title: 'X', state: 'gone' }] };
  const h = { id: 'h', title: 'H', mergeAfterPending: [{ id: 'f', title: 'F', state: 'open' }] };
  assert.deepStrictEqual(M.skipWaiting([a, f, b]).go.map(t => t.id), ['a', 'f', 'b']);
  const r = M.skipWaiting([f, h, b, g]);
  assert.deepStrictEqual(r.go.map(t => t.id), ['b']);
  assert.deepStrictEqual(r.waits.map(w => [w.t.id, w.on]), [['f', ['A']], ['h', ['F']], ['g', ['X']]]);
  assert.deepStrictEqual(M.skipWaiting([a, f, h]).go.map(t => t.id), ['a', 'f', 'h'], 'catena: in ordine passano tutte');
});

test('Unisci tutte: la correttiva della task rossa si salta con il motivo, la pronta dopo si unisce; il pulsante non la conta', { timeout: 90000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-mf-')));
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
    // «Rotta» con i test rossi (il file rosso non è in un commit: la correttiva parte dal suo ramo senza)
    const rotta = await A.createTask(repo, { request: 'Rotta' });
    fs.writeFileSync(path.join(rotta.worktree, 'rotta.js'), '// rotta\n');
    sh(rotta.worktree, 'add', '-A'); sh(rotta.worktree, 'commit', '-q', '-m', 'rotta');
    fs.writeFileSync(path.join(rotta.worktree, 'rosso'), 'x\n');
    const fix = await A.createTask(repo, { request: 'Correggi Rotta', fromTaskId: rotta.id, mergeAfter: [{ id: rotta.id, title: 'Rotta' }] });
    fs.writeFileSync(path.join(fix.worktree, 'fix.js'), '// fix\n');
    const coupon = await A.createTask(repo, { request: 'Coupon' });
    fs.writeFileSync(path.join(coupon.worktree, 'coupon.js'), '// coupon\n');
    const all = [rotta, fix, coupon];
    for (const t of all) S.writeJson(path.join(t.worktree, '.maat', 'status.json'), { step: 'code', state: 'running' });
    await refresh();
    for (const t of all) S.writeJson(path.join(t.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    let runs = [];
    for (let i = 0; i < 300; i++) {
      runs = [];
      for (const t of all) runs.push((await S.testRuns(repo, t.id)).slice(-1)[0]);
      if (runs.every(Boolean)) break;
      await sleep(50);
    }
    assert.deepStrictEqual(runs.map(r => r && r.ok), [false, true, true], 'Rotta rossa, le altre verdi');
    await refresh({ simulate: true });
    const p = last(f).projects[0];
    assert.deepStrictEqual(p.tasks.find(t => t.id === fix.id).mergeAfterPending, [{ id: rotta.id, title: 'Rotta', state: 'open' }]);
    assert.deepStrictEqual(p.order, [rotta.id, fix.id, coupon.id], 'la correttiva viene prima di «Coupon»');

    // il pulsante del pannello: conta solo «Coupon» (meno di due: nessun pulsante «Unisci tutte le pronte»)
    const ROOT = path.join(__dirname, '..');
    const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
    const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
    ctx.window = vm.runInContext('globalThis', ctx);
    const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
    for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
    vm.runInContext("window.MaatI18n.setLang('it')", ctx);
    const view = q => { ctx.P = q; return vm.runInContext('mergeView(P)', ctx); };
    assert.ok(!/Unisci tutte le pronte/.test(view(p)), 'la correttiva non si conta');
    const p2 = JSON.parse(JSON.stringify(p));
    p2.tasks.find(t => t.id === fix.id).mergeAfterPending = [];
    assert.match(view(p2), /Unisci tutte le pronte \(2\)/, 'senza l\'attesa la conterebbe');

    answers.push({ match: /^Unire 1 task/, reply: 'Unisci tutte' }, { match: /^Unite in /, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    assert.ok(f.shown.some(m => /Saltate perché aspettano un'altra task: Correggi Rotta \(aspetta «Rotta»\)\./.test(m)), f.shown.join('\n'));
    const log = sh(repo, 'log', '--format=%s', 'main');
    assert.match(log, /Maat: Coupon/, f.shown.join('\n'));
    assert.ok(!/Rotta/.test(log), 'né la rossa né la sua correttiva');
    assert.ok(!f.shown.some(m => /Mi sono fermato/.test(m)), 'non si ferma alla correttiva');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
