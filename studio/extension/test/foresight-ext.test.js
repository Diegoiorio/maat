'use strict';
require('./lang-it');
// Conflitti visti in anticipo e rischio delle modifiche, dentro l'estensione: il pannello riceve la coppia che litiga
// (calcolata in sottofondo, senza toccare rami né cartelle) e il rischio di ogni file; la conferma di unione li dice.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* ancora no */ } await sleep(50); } return false; };

test('estensione: coppia che litiga vista prima di unire, rischio dei file, righe in più nella conferma di unione', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-fx-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'cart.js'), Array.from({ length: 12 }, (_, i) => `riga ${i + 1}`).join('\n') + '\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');

  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  // niente aggiornamento periodico (ogni 3 s): così il modello nuovo può arrivare solo dal giro in sottofondo
  const origSI = global.setInterval;
  global.setInterval = (fn, ms, ...a) => (ms === 3000 ? { unref() {}, ref() {} } : origSI(fn, ms, ...a));
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    for (const r of ['Coupon', 'IVA']) { await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: r, mode: 'change', start: 'go' } }); await sleep(5); }
    const byTitle = s => last(f).projects[0].tasks.find(t => t.title === s);
    const coupon = byTitle('Coupon'), iva = byTitle('IVA');
    const refsBefore = sh(repo, 'for-each-ref', '--format=%(refname) %(objectname)');
    const edit = (wt, s) => { const p = path.join(wt, 'cart.js'); const l = fs.readFileSync(p, 'utf8').split('\n'); l[5] = s; fs.writeFileSync(p, l.join('\n')); };
    edit(coupon.worktree, 'sconto del 10%');
    edit(iva.worktree, 'IVA al 22%');
    fs.mkdirSync(path.join(coupon.worktree, 'db', 'migrations'), { recursive: true });
    fs.writeFileSync(path.join(coupon.worktree, 'db', 'migrations', '1.sql'), 'ALTER TABLE ordini ADD sconto int;\n');
    await refresh();
    // il giro in sottofondo finisce e chiede da solo un aggiornamento del pannello
    const pair = () => ((last(f).projects[0].conflicts || {}).pairs || [])[0];
    assert.ok(await until(() => pair() && pair().state === 'conflict'), `coppia: ${JSON.stringify(pair())}`);
    const p = last(f).projects[0];
    assert.deepStrictEqual(pair().files.map(x => x.file), ['cart.js']);
    assert.strictEqual(pair().files[0].hunks[0].a[0], 6);
    assert.strictEqual(p.conflicts.conflicts, 1);
    assert.ok(p.conflicts.reason, 'il perché dell\'ordine');
    assert.strictEqual(sh(repo, 'for-each-ref', '--format=%(refname) %(objectname)'), refsBefore, 'nessun riferimento toccato');
    assert.strictEqual(sh(coupon.worktree, 'status', '--porcelain', '--untracked-files=all').split('\n').map(l => l.trim()).filter(l => !l.includes('.maat/')).sort().join('|'), '?? db/migrations/1.sql|M cart.js', 'la cartella della task resta com\'era');
    // rischio dei file nel modello
    const cr = p.tasks.find(t => t.id === coupon.id).risk;
    assert.deepStrictEqual(cr.files.map(x => [x.file, x.reasons.map(r => r.code)]), [['db/migrations/1.sql', ['migration']], ['cart.js', ['tests']]]);
    assert.strictEqual(cr.first, 1);

    // Coupon è fatta: la conferma di unione dice cosa guardare per primo e chi litigherà dopo
    fs.writeFileSync(path.join(coupon.worktree, '.maat', '2026-12-22-coupon.md'), '# Registro\n');
    fs.writeFileSync(path.join(coupon.worktree, '.maat', 'status.json'), JSON.stringify({ step: 'try', state: 'running' }));
    await refresh();
    assert.strictEqual(byTitle('Coupon').st, 'done');
    await f.send({ type: 'action', action: 'merge', project: repo, id: coupon.id }); // nessuna risposta: annulla
    const detail = f.shown.filter(s => /^DETTAGLIO .*git merge --no-ff/s.test(s)).pop() || '';
    assert.match(detail, /Da guardare per primi: 1 file\. db\/migrations\/1\.sql \(migrazione\)\./);
    assert.match(detail, /Dopo questa unione dovranno sistemare dei conflitti: «IVA»\./);
    assert.ok(!fs.existsSync(path.join(repo, 'db')), 'non unita');
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    global.setInterval = origSI;
  }
});
