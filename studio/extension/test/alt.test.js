'use strict';
require('./lang-it');
// Seconda proposta: stessa richiesta in un worktree suo; fuori dall'ordine di unione e dai file in comune;
// «Tieni questa» unisce la scelta e scarta le altre; una proposta superata compare come da scartare.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode, taskArgs } = require('./helpers');
const A = require('../lib/actions');
const M = require('../lib/model');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

function newRepo(tag) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maat-studio-${tag}-`)));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return repo;
}

test('seconda proposta: titolo numerato, stessa radice, nota per Claude, anche con la specifica', async () => {
  const repo = newRepo('alt1');
  const a = await A.createTask(repo, { request: 'Sconti con coupon', mode: 'change' });
  const b = await A.createAlternative(repo, a.id);
  assert.strictEqual(b.title, 'Sconti con coupon · proposta 2');
  assert.strictEqual(b.altOf, a.id);
  assert.notStrictEqual(b.branch, a.branch);
  assert.notStrictEqual(b.worktree, a.worktree);
  assert.ok(fs.existsSync(b.worktree));
  assert.deepStrictEqual(A.claudeArgs(a), ['/maat:change Sconti con coupon'], 'la prima resta com\'era');
  assert.deepStrictEqual(A.claudeArgs(b), [`/maat:change Sconti con coupon — ${A.ALT_NOTE}`]);
  // dalla seconda: la radice resta la prima, il numero cresce
  const c = await A.createAlternative(repo, b.id);
  assert.strictEqual(c.title, 'Sconti con coupon · proposta 3');
  assert.strictEqual(c.altOf, a.id);
  // con la specifica: la nota va nel file, gli argomenti restano il percorso
  const s = await A.createTask(repo, { request: '# IVA\n\nTotale con IVA.', mode: 'change', title: 'IVA', spec: true, depth: 'deep' });
  const s2 = await A.createAlternative(repo, s.id);
  assert.strictEqual(s2.depth, 'deep');
  assert.deepStrictEqual(A.claudeArgs(s2), ['/maat:change .maat/studio/spec.md']);
  const spec = fs.readFileSync(path.join(s2.worktree, '.maat', 'studio', 'spec.md'), 'utf8');
  assert.ok(spec.startsWith('# IVA\n\nTotale con IVA.') && spec.includes(A.ALT_NOTE), spec);
  assert.ok(!fs.readFileSync(path.join(s.worktree, '.maat', 'studio', 'spec.md'), 'utf8').includes(A.ALT_NOTE), 'la prima specifica non cambia');
  await assert.rejects(A.createAlternative(repo, 'nessuna'), /non esiste/);
});

test('proposte: fuori dall\'ordine e dai file in comune; Tieni questa unisce e scarta le altre; superata da scartare', async () => {
  const repo = newRepo('alt2');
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
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const P = () => last(f).projects[0];
    const byTitle = s => P().tasks.find(t => t.title === s);
    const one = byTitle('Coupon');
    await f.send({ type: 'action', action: 'alt', project: repo, id: one.id });
    const two = byTitle('Coupon · proposta 2');
    assert.ok(byTitle('Coupon · proposta 1'), 'anche la prima si chiama «proposta 1»');
    assert.ok(two, 'creata la seconda proposta');
    const term = f.terminals.find(t => t.creationOptions.name === 'Maat · Coupon · proposta 2');
    assert.ok(term && /^\/maat:change Coupon — /.test(taskArgs(term.creationOptions.shellArgs)[0]), 'Claude avviato con la nota');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'IVA', mode: 'change', start: 'go' } });
    // stesse modifiche allo stesso file: per due proposte è normale, per un'altra task no
    for (const t of [one, two, byTitle('IVA')]) fs.writeFileSync(path.join(t.worktree, 'cart.js'), `${t.title}\n`);
    S.writeJson(path.join(one.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    S.writeJson(path.join(two.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    let p = P();
    assert.deepStrictEqual(p.tasks.find(t => t.id === one.id).alts, [two.id]);
    assert.strictEqual(p.tasks.find(t => t.id === two.id).altState, 'choose');
    assert.ok(!p.order.includes(one.id) && !p.order.includes(two.id), 'le proposte non sono nell\'ordine di unione');
    assert.ok(p.order.includes(byTitle('IVA').id));
    const ov = p.links.filter(l => l.kind === 'overlap');
    assert.ok(ov.length >= 1 && ov.every(l => [l.a, l.b].includes(byTitle('IVA').id)), `nessuna sovrapposizione fra proposte: ${JSON.stringify(ov)}`);
    assert.ok(!f.shown.some(m => /«Coupon» e «Coupon · proposta 2»/.test(m)), 'nessun avviso fra proposte');
    assert.ok(f.shown.some(m => /2 proposte pronte da confrontare/.test(m)), `notifica di confronto: ${JSON.stringify(f.shown)}`);
    assert.ok(!f.shown.some(m => /Coupon.*pronta da unire/.test(m)), 'una proposta non è «pronta da unire»');

    // Fatti consigliare: sessione nella cartella principale, sola lettura, verdetto letto dal file
    await f.send({ type: 'action', action: 'compare', project: repo, id: two.id });
    const ct = f.terminals.find(t => t.creationOptions.name === 'Maat · confronto · Coupon');
    assert.ok(ct, 'terminale del confronto');
    assert.strictEqual(path.resolve(ct.creationOptions.cwd), path.resolve(repo));
    const arg = ct.creationOptions.shellArgs[ct.creationOptions.shellArgs.length - 1];
    // gli agganci delle richieste nel terminale, in una cartella del confronto (non nella cartella principale)
    assert.strictEqual(ct.creationOptions.shellArgs[0], '--settings');
    const hdir = S.compareHooksDir(repo, one.id);
    assert.strictEqual(ct.creationOptions.env.MAAT_STUDIO_WT, hdir);
    // la sessione chiede il permesso di scrivere il verdetto: il pannello lo vede e risponde al terminale del confronto
    const tr = path.join(hdir, 'trascritto.jsonl');
    fs.mkdirSync(path.join(hdir, '.maat', 'studio'), { recursive: true });
    fs.writeFileSync(tr, JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() - 20000).toISOString(), message: { id: 'm1', content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: S.compareFile(repo, one.id), content: 'x' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n');
    fs.writeFileSync(path.join(hdir, '.maat', 'studio', 'session.json'), JSON.stringify({ session_id: 'confronto-1234', transcript_path: tr }));
    fs.writeFileSync(path.join(hdir, '.maat', 'studio', 'ask.json'), JSON.stringify({ message: 'Claude needs your permission to use Write', notification_type: 'permission_prompt' }));
    await refresh();
    const cl = P().tasks.find(t => t.id === two.id).compareLive;
    assert.ok(cl && cl.ask && cl.ask.kind === 'perm', `la richiesta del confronto: ${JSON.stringify(cl)}`);
    const k0 = ct.keys.length;
    await f.send({ type: 'action', action: 'compareAskAnswer', project: repo, id: two.id, arg: 'yes@' + cl.ask.at });
    assert.deepStrictEqual(ct.keys.slice(k0), [['1', false]], '«Sì» al terminale del confronto');
    fs.rmSync(path.join(hdir, '.maat', 'studio', 'ask.json'));
    assert.ok(arg.includes(`P1 = ramo ${one.branch}`) && arg.includes(`P2 = ramo ${two.branch}`) && arg.includes(S.compareRel(one.id)) && /Non modificare/.test(arg), arg);
    fs.writeFileSync(S.compareFile(repo, one.id), '**Consiglio:** P2\nPiù semplice.\n\n## P1\n- ok\n');
    await refresh();
    const cmp = P().tasks.find(t => t.id === one.id).compare;
    assert.strictEqual(cmp && cmp.pick, 2, 'verdetto letto: consiglia P2');
    assert.strictEqual(P().tasks.find(t => t.id === two.id).comparing, true, 'sessione di confronto aperta');

    // Tieni la seconda: unisci, più tardi, scarta l'altra
    answers.push('Unisci', 'Più tardi', 'Scarta');
    await f.send({ type: 'action', action: 'keepAlt', project: repo, id: two.id });
    const reg = await M.loadRegistry(repo);
    assert.strictEqual(reg.tasks.find(t => t.id === two.id).merged, true, 'la scelta è unita');
    assert.ok(!reg.tasks.some(t => t.id === one.id), 'l\'altra è scartata');
    assert.ok(!fs.existsSync(one.worktree), 'worktree dell\'altra tolto');
    assert.strictEqual(sh(repo, 'branch', '--list', one.branch), '', 'ramo dell\'altra tolto');
    assert.strictEqual(fs.readFileSync(path.join(repo, 'cart.js'), 'utf8'), 'Coupon · proposta 2\n');

    // una terza proposta di un'altra richiesta, lasciata indietro dopo l'unione: «superata»
    const iva = byTitle('IVA');
    await f.send({ type: 'action', action: 'alt', project: repo, id: iva.id });
    const iva2 = byTitle('IVA · proposta 2');
    fs.writeFileSync(path.join(iva2.worktree, 'iva.js'), 'iva\n');
    S.writeJson(path.join(iva2.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    answers.push('Unisci', 'Più tardi', undefined); // non scartare subito
    await f.send({ type: 'action', action: 'keepAlt', project: repo, id: iva2.id });
    await refresh();
    p = P();
    const left = p.tasks.find(t => t.id === iva.id);
    assert.strictEqual(left.altState, 'superseded');
    assert.strictEqual(left.supersededBy, 'IVA · proposta 2');
    assert.ok(!p.order.includes(iva.id), 'la superata non si unisce');
    assert.ok(fs.existsSync(iva.worktree), 'senza conferma non si scarta niente');
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});

test('verdetto del confronto: varianti della prima riga, assente, file mancante', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cmp-')));
  const put = (root, text) => { const f = S.compareFile(dir, root); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  put('a', 'Consiglio: P1\nmotivo'); put('b', '  **Consiglio**: P 3\n'); put('c', 'Nessuna scelta netta\n');
  assert.strictEqual(S.readCompare(dir, 'a').pick, 1);
  assert.strictEqual(S.readCompare(dir, 'b').pick, 3);
  assert.strictEqual(S.readCompare(dir, 'c').pick, null);
  assert.strictEqual(S.readCompare(dir, 'nessuno'), null);
});
