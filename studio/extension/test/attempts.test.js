'use strict';
require('./lang-it');
// Due tentativi a confronto: una specifica che parte come due task (una per motore), il motore della «proposta N»,
// la vista fianco a fianco (test, righe, file, token, durata, riassunto; il migliore di ogni riga in evidenza, nessun
// vincitore), «Confronta le due» fra i due rami, e i legami fra le proposte in elenco, mappa e barra laterale.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode, taskArgs } = require('./helpers');
const A = require('../lib/actions');
const M = require('../lib/model');
const S = require('../lib/studio');
const AT = require('../lib/attempts');

const ROOT = path.join(__dirname, '..');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);

function newRepo(tag) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maat-studio-${tag}-`)));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return repo;
}

// Il pannello in una sandbox: rendering, clic finti, messaggi del modello; i messaggi all'estensione in window.__sent.
function panel() {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const on = {};
  const doc = new Proxy({}, { get: (t, k) => (k === 'addEventListener' ? (type, fn) => { on[type] = fn; } : any()) });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { on['w:' + type] = fn; }, requestAnimationFrame: () => 0, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  const run = (expr, D) => { ctx.D = D; return vm.runInContext(expr, ctx); };
  const el = attrs => ({ dataset: attrs, tagName: 'DIV', closest: sel => { const m = /^\[data-([a-z-]+)\]$/.exec(sel); if (!m) return null; const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? el(attrs) : null; } });
  return { run, click: attrs => on.click({ target: el(attrs), preventDefault() {}, stopPropagation() {} }), model: d => on['w:message']({ data: { type: 'model', data: d } }), sent: () => vm.runInContext('window.__sent || []', ctx) };
}
const T = (id, extra = {}) => ({ id, title: `Coupon · proposta ${id}`, st: 'done', at: 4, percent: 100, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], events: [], phaseTimes: [0, 0, 0, 0, 0], created: 1000, worktree: `/r/negozio-${id}`, branch: `maat/coupon-${id}`, base: 'main', ...extra });
// Due proposte: la 1 (Claude Code) con test verdi, la 2 (Codex) con test verdi e meno righe, token e tempo.
function pair(o1 = {}, o2 = {}) {
  const one = T('1', { title: 'Coupon', engine: 'claude', alts: ['2'], altState: 'choose', created: 1000, doneAt: 1000 + 40 * 60000, adds: 120, dels: 10, files: [{ file: 'a.js', status: 'M' }, { file: 'b.js', status: 'M' }, { file: 'c.js', status: 'A' }], lastTest: { ok: true, passed: 12, failed: 0, at: 5 }, summary: 'Coupon con una tabella nuova.', ...o1 });
  const two = T('2', { title: 'Coupon · proposta 2', altOf: '1', engine: 'codex', alts: ['1'], altState: 'choose', created: 2000, doneAt: 2000 + 25 * 60000, adds: 40, dels: 5, files: [{ file: 'a.js', status: 'M' }, { file: 'p.md', status: 'P', planned: true }], lastTest: { ok: true, passed: 12, failed: 0, at: 6 }, summary: 'Coupon nel carrello, senza tabelle.', ...o2 });
  return { repo: '/r/negozio', name: 'negozio', base: 'main', tasks: [one, two], drafts: [], links: [], events: [], env: [], order: [], sim: {}, usage: { tasks: [{ key: 't:1', total: 900000 }, { key: 't:2', total: 300000 }] } };
}
const bestCells = (html, row) => [...html.matchAll(new RegExp(`<div class="cc( cbest)?" data-row="${row}">`, 'g'))].map(m => !!m[1]);

test('due tentativi: due task insieme, un motore ciascuna, nota della proposta in tutte e due, stessa partenza', async () => {
  const repo = newRepo('att1');
  const [a, b] = await A.createAttempts(repo, { request: '# Coupon\n\nSconti con coupon.', title: 'Coupon', mode: 'change', spec: true, depth: 'minimal', draftId: 'd1', issue: { number: 7, url: 'u' } }, ['claude', 'codex']);
  assert.strictEqual(a.title, 'Coupon');
  assert.strictEqual(b.title, 'Coupon · proposta 2');
  assert.strictEqual(b.altOf, a.id);
  assert.deepStrictEqual([a.engine, b.engine], ['claude', 'codex'], 'il motore scelto per ognuna');
  assert.ok(a.pair && !b.pair, 'la prima sa di essere in coppia');
  assert.notStrictEqual(a.worktree, b.worktree);
  for (const x of [a, b]) assert.ok(fs.readFileSync(path.join(x.worktree, '.maat', 'studio', 'spec.md'), 'utf8').includes(A.ALT_NOTE), `nota nella specifica di ${x.title}`);
  assert.strictEqual(a.draftId, 'd1'); assert.strictEqual(b.draftId, null, 'la bozza resta della prima');
  assert.ok(a.issue && !b.issue, 'l\'Issue resta della prima');
  // senza specifica: la nota negli argomenti, per entrambe
  const [c, d] = await A.createAttempts(repo, { request: 'Spedizione gratis', mode: 'change' }, ['codex', 'nessuno']);
  assert.deepStrictEqual(A.claudeArgs(c), [`/maat:change Spedizione gratis — ${A.ALT_NOTE}`]);
  assert.deepStrictEqual(A.claudeArgs(d), [`/maat:change Spedizione gratis — ${A.ALT_NOTE}`]);
  assert.deepStrictEqual([c.engine, d.engine || null], ['codex', null], 'un motore sconosciuto non si scrive');
  // in attesa di un'altra task: aspettano tutte e due
  const [w1, w2] = await A.createAttempts(repo, { request: 'IVA', mode: 'change', waitForId: c.id }, ['claude', 'claude']);
  assert.deepStrictEqual([w1.waitingFor, w2.waitingFor, w1.worktree, w2.worktree], [c.id, c.id, null, null]);
  // il modello: il segno di coppia arriva al pannello e le due si conoscono
  const reg = await M.loadRegistry(repo);
  assert.ok(reg.tasks.find(x => x.id === a.id).pair);
  const p = await M.collectProject(repo);
  const ma = p.tasks.find(x => x.id === a.id), mb = p.tasks.find(x => x.id === b.id);
  assert.strictEqual(ma.pair, true);
  assert.deepStrictEqual([ma.alts, mb.alts], [[b.id], [a.id]]);
  assert.deepStrictEqual([ma.engine, mb.engine], ['claude', 'codex']);
  // un'altra proposta con il suo motore
  const e = await A.createAlternative(repo, b.id, { engine: 'codex' });
  assert.deepStrictEqual([e.title, e.altOf, e.engine], ['Coupon · proposta 3', a.id, 'codex']);
  const f0 = await A.createAlternative(repo, a.id);
  assert.strictEqual(f0.engine, undefined, 'senza scelta: lo decide l\'avvio, come prima');
});

test('fine del lavoro e file diversi fra due cartelle (anche non salvati in un commit)', () => {
  assert.strictEqual(M.doneAt({ st: 'run', events: [{ type: 'status', state: 'done', at: 5 }] }), null, 'al lavoro: nessuna fine');
  assert.strictEqual(M.doneAt({ st: 'done', events: [{ type: 'status', state: 'running', at: 3 }, { type: 'status', step: 'done', state: 'done', at: 9 }, { type: 'note', at: 12 }] }), 9);
  assert.strictEqual(M.doneAt({ st: 'merged', events: [], mergedAt: 20 }), 20);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-att2-')));
  const wa = path.join(root, 'a'), wb = path.join(root, 'b');
  for (const [w, files] of [[wa, { 'x.js': 'uguale\n', 'y.js': 'A\n', 'solo-a.js': '1\n', 'sub/z.js': 'za\n' }], [wb, { 'x.js': 'uguale\n', 'y.js': 'B\n', 'solo-b.js': '2\n', 'sub/z.js': 'zb\n' }]]) {
    for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.writeFileSync(path.join(w, f), c); }
  }
  const files = AT.filesBetween(
    { worktree: wa, files: [{ file: 'x.js' }, { file: 'y.js' }, { file: 'solo-a.js' }, { file: 'sub/z.js' }, { file: 'piano.md', planned: true }] },
    { worktree: wb, files: [{ file: 'x.js' }, { file: 'solo-b.js' }, { file: '.maat/status.json' }] });
  assert.deepStrictEqual(files, [
    { file: 'solo-a.js', inA: true, inB: false }, { file: 'solo-b.js', inA: false, inB: true },
    { file: 'sub/z.js', inA: true, inB: true }, { file: 'y.js', inA: true, inB: true },
  ], 'uguali esclusi, previsti dal piano e .maat ignorati');
  assert.strictEqual(AT.attemptNumber([{ id: 'b', altOf: 'a', created: 2 }, { id: 'a', created: 1 }, { id: 'z', created: 0 }], { id: 'b', altOf: 'a' }), 2);
});

test('vista a confronto: tutte le misure fianco a fianco, il migliore di ogni riga in verde, nessun vincitore', () => {
  const P = panel();
  const p = pair();
  P.model({ setup: { lang: 'it' }, projects: [p] });
  const html = P.run('compareView(D, D.tasks[0])', p);
  for (const s of ['Motore', 'Claude Code', 'Codex', 'Test', '✓ 12 verdi', 'Righe cambiate', '+120', '+40', 'File toccati', '3 file', '1 file', 'Token', '900 k', '300 k', 'Durata', '40 min', '25 min', 'Riassunto', 'Coupon con una tabella nuova.', 'Coupon nel carrello, senza tabelle.']) assert.ok(html.includes(s), `manca «${s}»`);
  assert.match(html, /Claude Code <i>vs<\/i> Codex/, 'i due motori in testa');
  // stessi test verdi: in verde la seconda per righe, file, token e durata; i test pari non si evidenziano
  assert.deepStrictEqual(bestCells(html, 'tests'), [false, false]);
  for (const r of ['lines', 'files', 'tokens', 'time']) assert.deepStrictEqual(bestCells(html, r), [false, true], r);
  assert.match(html, /Non è un vincitore: decidi tu\./, 'lo dice');
  assert.ok(!/vincitor|consiglia|migliore in assoluto/i.test(html.replace('Non è un vincitore: decidi tu.', '')), 'nessun vincitore automatico');
  assert.ok(!/class="[^"]*(winner|altc-rec)/.test(html), 'nessuna colonna segnata come vincitrice');
  // i comandi: Scegli questa (per ognuna), Differenze, Confronta le due
  assert.strictEqual((html.match(/data-act="keepAlt" data-id="(1|2)" (?!disabled)/g) || []).length, 2, 'Scegli questa attivo per tutte e due');
  assert.match(html, /data-act="diff" data-id="1"/); assert.match(html, /data-act="diff" data-id="2"/);
  assert.match(html, /data-act="cmpBoth" data-id="1" data-arg="2"/);
  // meno test rossi: in verde quella con meno rossi; righe e file non contano più (risultati diversi)
  const p2 = pair({ lastTest: { ok: false, passed: 10, failed: 2, at: 5 } }, {});
  const h2 = P.run('compareView(D, D.tasks[1])', p2);
  assert.deepStrictEqual(bestCells(h2, 'tests'), [false, true]);
  assert.match(h2, /✕ 2 rossi/);
  assert.deepStrictEqual(bestCells(h2, 'lines'), [false, false], 'meno righe non vuol dire meglio se i test differiscono');
  assert.deepStrictEqual(bestCells(h2, 'files'), [false, false]);
  // una ancora al lavoro: non si sceglie, la durata non si confronta
  const p3 = pair({}, { st: 'run', doneAt: null, altState: 'choose', summary: null });
  const h3 = P.run('compareView(D, D.tasks[0])', p3);
  assert.match(h3, /data-act="keepAlt" data-id="2" disabled/);
  assert.match(h3, /in corso da/);
  assert.deepStrictEqual(bestCells(h3, 'time'), [false, false]);
  assert.match(h3, /Ancora al lavoro: il riassunto arriva alla fine\./);
  // una sola proposta: niente da confrontare
  assert.match(P.run('compareView(D, D.tasks[0])', { ...p, tasks: [{ ...p.tasks[0], alts: [] }] }), /Una sola proposta/);
  // i numeri dalla funzione: senza dati, nessun migliore; pari, nessuno
  assert.deepStrictEqual(Array.from(P.run('bestOf([3, null])')), []);
  assert.deepStrictEqual(Array.from(P.run('bestOf([2, 2])')), []);
  assert.deepStrictEqual(Array.from(P.run('bestOf([5, 1, 1])')), [1, 2]);
  // la scheda Confronto nel dettaglio della task, e il pulsante dalla scheda Riepilogo
  P.run("selProject = '/r/negozio'; selTask = '1'; dtab = 'compare'");
  const det = P.run('detailView()');
  assert.match(det, /data-dtab="compare"/);
  assert.match(det, /Tentativi a confronto · 2/);
  P.run("dtab = 'summary'");
  assert.match(P.run('detailView()'), /data-dtab="compare"[^>]*>⇄ Fianco a fianco/);
  // una task senza proposte non ha la scheda
  P.model({ setup: { lang: 'it' }, projects: [{ ...p, tasks: [{ ...p.tasks[0], alts: [], altState: null }] }] });
  P.run("selTask = '1'; dtab = 'compare'");
  const solo = P.run('detailView()');
  assert.ok(!solo.includes('data-dtab="compare"') && !solo.includes('Tentativi a confronto'), 'senza proposte niente confronto');
});

test('specifica come due tentativi: scelta dei motori, argomenti per l\'estensione, solo un motore pronto', () => {
  const P = panel();
  const p = pair();
  const both = { lang: 'it', engine: 'claude', engines: { claude: { ready: true }, codex: { ready: true } } };
  P.model({ setup: both, projects: [p] });
  // dallo studio: «Avvia subito la task», poi «Due a confronto», poi il motore della seconda
  P.run("selProject = '/r/negozio'; newStudio('free'); studio.free = 'Sconti con coupon'; studio.how = 'task'");
  assert.match(P.run('studioView(projects()[0])'), /data-attempts="2"/);
  P.click({ attempts: '2' });
  let html = P.run('studioView(projects()[0])');
  assert.match(html, /data-aeng="0:claude"/); assert.match(html, /data-aeng="1:codex"/);
  assert.match(html, /<button class="chip btnchip on" data-aeng="0:claude">/, 'predefinito: uno per motore');
  assert.match(html, /<button class="chip btnchip on" data-aeng="1:codex">/);
  assert.match(html, /Crea i due tentativi e avvia/);
  P.click({ aeng: '1:claude' });
  assert.deepStrictEqual(Array.from(P.run('studio.engines')), ['claude', 'claude']);
  P.click({ aeng: '1:codex' });
  P.run('studioGo()');
  const sent = P.sent().filter(m => m.action === 'specStart').pop();
  assert.ok(sent, JSON.stringify(P.sent()));
  assert.strictEqual(sent.arg.how, 'task');
  assert.strictEqual(sent.arg.attempts, 2);
  assert.deepStrictEqual(Array.from(sent.arg.engines), ['claude', 'codex']);
  // dalla bozza pronta: «Fanne una task» con due tentativi
  const d = { id: 'd1', st: 'ready', session: true, how: 'questions', spec: '# Coupon\n', fields: { title: 'Coupon' }, events: [], questions: [] };
  P.model({ setup: both, projects: [{ ...p, drafts: [d] }] });
  P.run("selDraft = 'd1'; view = 'draft'");
  assert.match(P.run('draftView(projects()[0], draft("d1"))'), /data-attempts="2"/);
  P.click({ attempts: '2' });
  assert.match(P.run('draftView(projects()[0], draft("d1"))'), /Avvia i due tentativi/);
  P.click({ act: 'draftToTask', id: 'd1' });
  const dt = P.sent().filter(m => m.action === 'draftToTask').pop();
  assert.deepStrictEqual([dt.arg.id, dt.arg.attempts, Array.from(dt.arg.engines).join()], ['d1', 2, 'claude,codex']);
  // un tentativo solo: nessun argomento in più (prima l'estensione dice che l'avvio di prima è finito: il pulsante torna)
  P.run("clickedNow.clear()");
  P.click({ attempts: '1' });
  P.click({ act: 'draftToTask', id: 'd1' });
  const one = P.sent().filter(m => m.action === 'draftToTask').pop();
  assert.strictEqual(one.arg.attempts, undefined);
  // con un solo motore pronto: niente scelta, tutti e due con quello
  P.model({ setup: { lang: 'it', engine: 'codex', engines: { claude: { ready: false }, codex: { ready: true } } }, projects: [{ ...p, drafts: [d] }] });
  P.click({ attempts: '2' });
  const h1 = P.run('draftView(projects()[0], draft("d1"))');
  assert.ok(!h1.includes('data-aeng'), 'nessuna scelta del motore');
  assert.match(h1, /Tutti e due con Codex/);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(P.run('attemptsArg(dattempts.d1)'))), { attempts: 2, engines: ['codex', 'codex'] });
});

test('proposte collegate ovunque: barra laterale e lista delle task (P1/P2 con il motore), mappa con l\'arco «⇄»', () => {
  const P = panel();
  const p = pair();
  // una task in mezzo nell'elenco: le due proposte restano una accanto all'altra
  p.tasks = [p.tasks[0], T('x', { title: 'IVA', alts: [], altState: null, st: 'run', created: 1500 }), p.tasks[1]];
  p.order = ['x'];
  P.model({ setup: { lang: 'it' }, projects: [p] });
  const g = P.run('groupAttempts(D.tasks)', p).map(x => [x.t.id, x.pos]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(g)), [['1', 'alt-first'], ['2', 'alt-last'], ['x', '']]);
  const num = P.run('altNum(D, D.tasks[2])', p);
  assert.match(num, /⇄ P2<i>Cx<\/i>/, 'numero e motore');
  assert.match(num, /Le altre: P1 \(Claude Code\)/);
  assert.match(P.run('altNum(D, D.tasks[0])', p), /⇄ P1<i>CC<\/i>/);
  assert.strictEqual(P.run('altNum(D, D.tasks[1])', p), '', 'una task da sola non ha numero');
  // la lista delle task: il numero della proposta accanto al titolo senza «· proposta 2»
  P.run("selProject = '*'; view = 'tasks'; tasksFilter = 'active'");
  const list = P.run('tasksView()');
  assert.match(list, /<b>Coupon<\/b><span class="altn e-codex"/);
  // la mappa: arco «⇄» fra le due proposte, accanto anche se un'altra task sta in mezzo, etichette P1/P2 col motore
  const svg = P.run('taskMapSvg(D)', p);
  const nodes = [...svg.matchAll(/<g class="mn [^"]*" data-task="(\w+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(nodes, ['x', '1', '2']);
  assert.strictEqual((svg.match(/class="me e-alt"/g) || []).length, 1);
  assert.match(svg, /<title>«Coupon» e «Coupon · proposta 2» sono tentativi della stessa richiesta/);
  assert.match(svg, /<text class="ml"[^>]*>P1 · Claude Code<\/text>/);
  assert.match(svg, /<text class="ml"[^>]*>P2 · Codex<\/text>/);
  assert.match(svg, /aria-label="Mappa di 3 task: 0 collegamenti tra rami, 0 sovrapposizioni di file"/, 'l\'arco delle proposte non è un collegamento fra rami');
  assert.match(P.run('taskMap(D)', p), /tentativi a confronto/);
  // il pannello della barra laterale usa il gruppo per la staffa
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'chrome.js'), 'utf8'), /groupAttempts\(act\)\.map\(\(\{ t, pos \}\) => `<div class="row task \$\{pos\}/);
  // da fare per te: «Confronta» apre la scheda del confronto
  P.run("selProject = '*'; view = 'focus'; focusI = 0");
  P.model({ setup: { lang: 'it' }, projects: [pair()] });
  assert.match(P.run('focusView()'), /Tentativi a confronto · 2/);
});

test('estensione: due tentativi da una specifica, motore della proposta, «Confronta le due», barra laterale raggruppata', { timeout: 120000 }, async () => {
  const repo = newRepo('att3');
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  let tree = null;
  f.vscode.window.registerTreeDataProvider = (id, prov) => { tree = prov; return { dispose() {} }; };
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    // un motore solo pronto (qui nessuno dei due è sicuro): i motori chiesti dal pannello non contano, tutti e due col motore in uso
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { kind: 'free', free: 'Coupon nel carrello', fields: { title: 'Coupon' } }, how: 'task', depth: 'minimal', mode: 'change', start: 'go', attempts: 2, engines: ['claude', 'codex'] } });
    const P = () => last(f).projects[0];
    const one = P().tasks.find(t => t.title === 'Coupon · proposta 1'), two = P().tasks.find(t => t.title === 'Coupon · proposta 2');
    assert.ok(one && two, JSON.stringify(P().tasks.map(t => t.title)));
    assert.strictEqual(two.altOf, one.id);
    assert.deepStrictEqual([one.engine, two.engine], ['claude', 'claude']);
    const names = f.terminals.map(t => t.creationOptions.name);
    assert.ok(names.includes('Maat · Coupon · proposta 1') && names.includes('Maat · Coupon · proposta 2'), names.join(', '));
    for (const n of ['Maat · Coupon · proposta 1', 'Maat · Coupon · proposta 2']) assert.deepStrictEqual(taskArgs(f.terminals.find(t => t.creationOptions.name === n).creationOptions.shellArgs), ['/maat:change .maat/studio/spec.md'], n);
    assert.ok(toasts(f).some(t => /Avviati due tentativi di «Coupon»/.test(t)), toasts(f).join(' | '));
    const draft = P().drafts.find(d => d.taskId);
    assert.strictEqual(draft && draft.taskId, one.id, 'la bozza punta alla prima');

    // le due lavorano in modo diverso; «Confronta le due» apre la vista a più file di VS Code con i file diversi
    fs.writeFileSync(path.join(one.worktree, 'cart.js'), 'uno\ncoupon A\n');
    fs.writeFileSync(path.join(two.worktree, 'cart.js'), 'uno\ncoupon B\n');
    fs.writeFileSync(path.join(two.worktree, 'coupon.js'), 'nuovo\n');
    fs.writeFileSync(path.join(one.worktree, 'same.js'), 'x\n'); fs.writeFileSync(path.join(two.worktree, 'same.js'), 'x\n');
    await refresh();
    await f.send({ type: 'action', action: 'cmpBoth', project: repo, id: two.id, arg: one.id });
    const ch = f.executed.filter(a => a[0] === 'vscode.changes').pop();
    assert.ok(ch, JSON.stringify(f.executed.map(a => a[0])));
    assert.strictEqual(ch[1], 'Proposta 1 ↔ proposta 2 · Coupon');
    const rows = ch[2];
    assert.deepStrictEqual(rows.map(r => r[0].fsPath ? path.relative(two.worktree, r[0].fsPath) : 'vuoto'), ['cart.js', 'coupon.js'], 'solo i file diversi, la proposta 2 a destra');
    assert.strictEqual(rows[0][1].fsPath, path.join(one.worktree, 'cart.js'), 'proposta 1 a sinistra');
    assert.strictEqual(rows[1][1].scheme, 'maat-base', 'il file che nella proposta 1 non c\'è: lato vuoto');
    assert.deepStrictEqual(JSON.parse(rows[1][1].query), { empty: true });
    // senza la vista a più file (VS Code vecchio): uno alla volta
    f.vscode._onCommand = c => { if (c === 'vscode.changes') throw new Error('comando sconosciuto'); };
    const qp = f.vscode.window.showQuickPick, picks = [];
    f.vscode.window.showQuickPick = async (items, o) => { picks.push({ items, o }); return items.find(i => i.label === 'coupon.js'); };
    await f.send({ type: 'action', action: 'cmpBoth', project: repo, id: one.id, arg: two.id });
    f.vscode._onCommand = null;
    assert.deepStrictEqual(picks[0].items.map(i => `${i.label}: ${i.description}`), ['cart.js: diverso', 'coupon.js: solo nella proposta 2']);
    const d1 = f.executed.filter(a => a[0] === 'vscode.diff').pop();
    assert.deepStrictEqual([JSON.parse(d1[1].query), d1[2].fsPath, d1[3]], [{ empty: true }, path.join(two.worktree, 'coupon.js'), 'coupon.js · proposta 1 ↔ proposta 2']);
    // nessuna differenza: lo dice
    fs.writeFileSync(path.join(two.worktree, 'cart.js'), 'uno\ncoupon A\n'); fs.unlinkSync(path.join(two.worktree, 'coupon.js'));
    await refresh();
    await f.send({ type: 'action', action: 'cmpBoth', project: repo, id: one.id, arg: two.id });
    assert.match(toasts(f).pop(), /Nessuna differenza: le proposte 1 e 2/);

    // la barra laterale di VS Code: un nodo per la richiesta, con dentro le due proposte, che apre il confronto
    const proj = tree.getChildren()[0];
    const items = tree.getChildren(proj);
    const grp = items.find(i => i.group);
    assert.ok(grp, items.map(i => i.label).join(', '));
    assert.strictEqual(grp.label, 'Coupon');
    assert.match(grp.description, /2 tentativi a confronto/);
    assert.deepStrictEqual(grp.command.arguments[0], { project: repo, task: one.id, view: 'flow', tab: 'compare' });
    assert.ok(!items.some(i => i.label === 'Coupon · proposta 2'), 'le proposte non sono ripetute fuori dal gruppo');
    const kids = tree.getChildren(grp);
    assert.deepStrictEqual(kids.map(k => k.label), ['Proposta 1 · Claude Code', 'Proposta 2 · Claude Code']);
    assert.strictEqual(kids[1].command.arguments[0].task, two.id);

    // una terza proposta da una task: con un solo motore pronto nessuna domanda
    let asked = 0;
    f.vscode.window.showQuickPick = async () => { asked++; return undefined; };
    await f.send({ type: 'action', action: 'alt', project: repo, id: two.id });
    f.vscode.window.showQuickPick = qp;
    assert.ok(P().tasks.some(t => t.title === 'Coupon · proposta 3'));
    assert.strictEqual(asked, 0, 'nessuna domanda sul motore');
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
