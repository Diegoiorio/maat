'use strict';
require('./lang-it');
// Revisione da un secondo agente: scelta del motore, il comando e il brief per il revisore, lo schema del risultato
// (valido e non), i rilievi importati come commenti con il codice citato, «Scarta», nessuna revisione durante
// un'unione, le etichette nel pannello. Mai un claude o un codex veri: terminali del VS Code finto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const SR = require('../lib/second-review');
const RV = require('../lib/review');
const M = require('../lib/model');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-sr-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), c); }
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
function boot(repo) {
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
  const close = () => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; };
  return { f, answers, refresh, close };
}
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
const good = (findings, verdict = findings.length ? 'defects' : 'clean') => JSON.stringify({ schema: SR.SCHEMA, verdict, summary: 'Fatto.', findings });

// ---------- lib pura ----------
test('motore del revisore: l\'altro se tutti e due sono pronti, altrimenti lo stesso; la scelta dell\'utente vince', () => {
  assert.deepStrictEqual(SR.chooseEngine('claude', { claude: true, codex: true }), { engine: 'codex', other: true });
  assert.deepStrictEqual(SR.chooseEngine('codex', { claude: true, codex: true }), { engine: 'claude', other: true });
  assert.deepStrictEqual(SR.chooseEngine('claude', { claude: true, codex: null }), { engine: 'claude', other: false }, 'Codex non pronto: lo stesso motore, sessione nuova');
  assert.deepStrictEqual(SR.chooseEngine('claude', { claude: true, codex: false }), { engine: 'claude', other: false });
  assert.deepStrictEqual(SR.chooseEngine(null, {}), { engine: 'claude', other: false }, 'senza motore: Claude Code');
  assert.deepStrictEqual(SR.chooseEngine('claude', { claude: false, codex: true }), { engine: 'codex', other: true }, 'il suo non è pronto, l\'altro sì');
  assert.deepStrictEqual(SR.chooseEngine('claude', { claude: true, codex: true }, 'claude'), { engine: 'claude', other: false }, 'scelto dall\'utente');
  assert.deepStrictEqual(SR.chooseEngine('claude', { claude: true, codex: false }, 'codex'), { engine: 'claude', other: false }, 'la scelta di un motore non pronto non vale');
});

test('comando del revisore: /maat:review con Claude Code e Maat, la skill con Codex, una riga, sola lettura, file del risultato', () => {
  const a = SR.prompt({ engine: 'claude', maat: true, title: 'Coupon', base: 'main', id: 'v1' });
  assert.match(a, /^\/maat:review /);
  assert.ok(!a.includes('\n'), 'una riga sola: è un argomento del terminale');
  assert.match(a, /\.maat\/studio\/review-v1\.md/);
  assert.match(a, /\.maat\/studio\/review-v1\.diff \(rispetto a main\)/);
  assert.match(a, /Sola lettura: non modificare, creare o cancellare file/);
  assert.match(a, /l'unico file che scrivi è \.maat\/studio\/review-v1\.json/);
  assert.match(a, /solo difetti reali/i);
  assert.match(a, /file, righe, gravità e lo scenario concreto in cui fallisce/);
  assert.match(a, /non le hai scritte tu/);
  const c = SR.prompt({ engine: 'codex', maat: true, title: 'Coupon', base: 'main', id: 'v1' });
  assert.match(c, /^Usa la skill «review» del plugin Maat \(\$review\)/);
  assert.ok(!c.includes('/maat:review'));
  const plain = SR.prompt({ engine: 'claude', maat: false, title: 'Coupon', base: 'main', id: 'v1' });
  assert.match(plain, /^Sei il revisore indipendente/, 'senza Maat: le istruzioni da sole');

  const b = SR.brief({ id: 'v1', title: 'Coupon', request: 'Aggiungi i coupon', spec: '', base: 'main', branch: 'maat/coupon', truncated: false });
  assert.match(b, /## Richiesta\n\nAggiungi i coupon/);
  assert.match(b, /"schema": esattamente "maat-studio\/review@1"/);
  assert.match(b, /"severity" \("high", "medium", "low"\)/);
  assert.match(b, /Solo difetti reali/);
  const s = SR.brief({ id: 'v1', title: 'C', request: 'r', spec: '# Spec\nTesto', base: 'main', branch: 'b', truncated: true });
  assert.match(s, /## Specifica\n\n# Spec\nTesto/, 'con la specifica: la specifica');
  assert.match(s, /tagliato perché troppo lungo/);
  // l'esempio dello schema nel brief è esso stesso valido
  const ex = /```json\n([\s\S]+?)\n```/.exec(b)[1];
  assert.strictEqual(SR.validate(ex).ok, true);
});

test('schema: valido, pulito, e non valido in ogni modo senza eccezioni', () => {
  const v = SR.validate(good([
    { file: 'src/a.js', line: 2, endLine: 3, severity: 'high', title: 'Totale negativo', scenario: 'Con un coupon grande', fix: 'Limita' },
    { file: './b.js', line: 4, severity: 'low', title: 'T', scenario: 'S' },
    { file: '../fuori.js', line: 1, severity: 'high', title: 'T', scenario: 'S' },
    { file: 'c.js', line: 0, severity: 'high', title: 'T', scenario: 'S' },
    { file: 'c.js', line: 3, endLine: 2, severity: 'high', title: 'T', scenario: 'S' },
    { file: 'c.js', line: 3, severity: 'critica', title: 'T', scenario: 'S' },
    { file: 'c.js', line: 3, severity: 'low', title: '', scenario: 'S' },
    { file: 'c.js', line: 3, severity: 'low', title: 'T' },
    { file: '/etc/passwd', line: 1, severity: 'low', title: 'T', scenario: 'S' },
    'testo',
  ]));
  assert.strictEqual(v.ok, true);
  assert.deepStrictEqual(v.findings.map(f => [f.file, f.line, f.endLine, f.severity]), [['src/a.js', 2, 3, 'high'], ['b.js', 4, 4, 'low']]);
  assert.deepStrictEqual(v.invalid.map(x => x.n), [3, 4, 5, 6, 7, 8, 9, 10], 'gli altri scartati con il motivo');
  assert.match(v.invalid[0].why, /fuori dal worktree/);
  assert.strictEqual(SR.validate(good([])).ok, true, 'nessun difetto: valido');
  assert.strictEqual(SR.validate('\uFEFF' + good([])).ok, true, 'con il BOM');
  const bad = [
    ['{non json', /non è JSON valido/],
    ['[]', /non è un oggetto JSON/],
    ['null', /non è un oggetto JSON/],
    [JSON.stringify({ schema: 'altro', verdict: 'clean', findings: [] }), /schema «maat-studio\/review@1» atteso, trovato «altro»/],
    [JSON.stringify({ schema: SR.SCHEMA, verdict: 'forse', findings: [] }), /verdict deve essere/],
    [JSON.stringify({ schema: SR.SCHEMA, verdict: 'clean' }), /manca la lista findings/],
    [good([{ file: 'a', line: 1, severity: 'low', title: 'T', scenario: 'S' }], 'clean'), /«clean» con dei rilievi/],
    [good([], 'defects'), /«defects» senza rilievi/],
    [good([{ file: 'a', line: 'uno', severity: 'low', title: 'T', scenario: 'S' }], 'defects'), /nessun rilievo valido: #1 line/],
  ];
  for (const [text, re] of bad) { const r = SR.validate(text); assert.strictEqual(r.ok, false, text); assert.match(r.error, re, text); }
});

test('etichette: in corso, un rilievo, tre rilievi, nessun difetto, risultato non valido, chiusa senza risultato', () => {
  assert.strictEqual(SR.label({ state: 'running' }), 'Revisione in corso…');
  assert.strictEqual(SR.label({ state: 'done', count: 1 }), 'Un rilievo');
  assert.strictEqual(SR.label({ state: 'done', count: 3 }), '3 rilievi');
  assert.strictEqual(SR.label({ state: 'done', count: 0 }), 'Nessun difetto trovato');
  assert.strictEqual(SR.label({ state: 'malformed', error: 'non è JSON valido (x)' }), 'Risultato della revisione non valido: non è JSON valido (x)');
  assert.strictEqual(SR.label({ state: 'failed' }), 'La revisione si è chiusa senza risultato');
  assert.strictEqual(SR.label(null), '');
});

test('scelta del motore in VS Code: con tutti e due pronti si chiede, l\'altro motore per primo; annullata: niente', async () => {
  let items = null, answer = 'first';
  const h = SR.host({
    vscode: { window: { showQuickPick: async it => { items = it; return answer === 'first' ? it[0] : answer === 'none' ? undefined : it[1]; } } },
    post: () => {}, refresh: async () => {}, ready: () => ({ claude: true, codex: true }), currentEngine: () => 'claude', engLabel: id => id.toUpperCase(),
  });
  assert.strictEqual(await h.pickEngine({ title: 'X', engine: 'claude' }), 'codex');
  assert.deepStrictEqual(items.map(i => i.id), ['codex', 'claude']);
  assert.match(items[0].description, /altro modello/);
  answer = 'second';
  assert.strictEqual(await h.pickEngine({ title: 'X', engine: 'claude' }), 'claude');
  answer = 'none';
  assert.strictEqual(await h.pickEngine({ title: 'X', engine: 'claude' }), undefined);
  items = null;
  assert.strictEqual(await h.pickEngine({ title: 'X', engine: 'claude' }, 'claude'), 'claude', 'motore già scelto: nessuna domanda');
  assert.strictEqual(items, null);
  const one = SR.host({ vscode: {}, post: () => {}, refresh: async () => {}, ready: () => ({ claude: true, codex: null }), currentEngine: () => 'claude', engLabel: x => x });
  assert.strictEqual(await one.pickEngine({ title: 'X' }), 'claude', 'un motore solo pronto: niente domanda');
});

// ---------- flusso dal pannello, con il VS Code finto ----------
async function startedTask(f, repo) {
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
  const t0 = last(f).projects[0].tasks.find(x => x.title === 'Coupon');
  fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'uno\nDUE\ntre\nquattro\n');
  fs.writeFileSync(path.join(t0.worktree, 'c.js'), 'nuovo\n');
  return t0;
}

test('pannello: la revisione parte in sola lettura nel worktree, i rilievi diventano commenti «dal revisore» con il codice, si scartano e si inviano', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n', 'b.txt': 'b\n' });
  const { f, refresh, close } = boot(repo);
  try {
    const t0 = await startedTask(f, repo);
    const agent = f.terminals.find(x => x.creationOptions.cwd === t0.worktree);
    const status0 = fs.readFileSync(path.join(t0.worktree, '.maat', 'status.json'), 'utf8').length;
    const nTerm = f.terminals.length;
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, nTerm + 1, 'un terminale nuovo, non quello dell\'agente');
    const term = f.terminals[nTerm];
    assert.strictEqual(term.creationOptions.cwd, t0.worktree, 'nel worktree della task');
    assert.strictEqual(term.creationOptions.env.MAAT_STUDIO_TASK, `r:${t0.id}`);
    assert.ok(!term.creationOptions.shellArgs.includes('--settings'), 'senza gli agganci della task: lo stato della task non cambia');
    const st = await SR.getState(repo, t0.id);
    assert.strictEqual(st.state, 'running');
    assert.strictEqual(st.engine, 'claude', 'Codex non pronto: lo stesso motore, in una sessione nuova');
    const arg = term.creationOptions.shellArgs.join(' ');
    assert.match(arg, /^\/maat:review /, 'Claude Code con Maat installato: /maat:review');
    assert.ok(arg.includes(SR.outRel(st.id)));
    const diff = fs.readFileSync(path.join(t0.worktree, ...SR.diffRel(st.id).split('/')), 'utf8');
    assert.match(diff, /^-due$/m, 'il diff contiene le modifiche non ancora in un commit');
    assert.match(diff, /^\+DUE$/m);
    assert.match(diff, /c\.js/, 'anche i file nuovi');
    assert.match(fs.readFileSync(path.join(t0.worktree, ...SR.briefRel(st.id).split('/')), 'utf8'), /## Richiesta\n\nCoupon/);
    assert.ok(!sh(t0.worktree, 'status', '--porcelain').includes('.maat'), 'i file del revisore restano fuori da git');
    assert.strictEqual(agent.sent.length, 0, 'nessun messaggio all\'agente della task');
    assert.strictEqual(fs.readFileSync(path.join(t0.worktree, '.maat', 'status.json'), 'utf8').length, status0, 'stato della task invariato');
    const task = () => last(f).projects[0].tasks.find(x => x.id === t0.id);
    await refresh();
    assert.strictEqual(task().secondReview.label, 'Revisione in corso…');
    // un secondo clic mentre gira: nessuna seconda sessione
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, nTerm + 1);

    // il risultato arriva: tre rilievi validi (uno fuori dal worktree scartato)
    fs.writeFileSync(path.join(t0.worktree, ...SR.outRel(st.id).split('/')), good([
      { file: 'src/a.js', line: 2, endLine: 3, severity: 'high', title: 'Maiuscole perse', scenario: 'Chi legge «due» non lo trova più', fix: 'Torna alle minuscole' },
      { file: 'c.js', line: 1, severity: 'low', title: 'File senza uso', scenario: 'Nessuno lo importa' },
      { file: 'src/a.js', line: 4, severity: 'medium', title: 'Riga in più', scenario: 'Il conteggio delle righe cambia' },
      { file: '../x.js', line: 1, severity: 'low', title: 'Fuori', scenario: 'S' },
    ]));
    await refresh();
    assert.strictEqual(task().secondReview.state, 'done');
    assert.strictEqual(task().secondReview.label, '3 rilievi');
    assert.strictEqual(task().secondReview.invalid, 1);
    const rev = task().review;
    assert.deepStrictEqual(rev.map(c => [c.file, c.line, c.endLine, c.by, c.severity, c.code]), [
      ['src/a.js', 2, 3, 'reviewer', 'high', 'DUE\ntre'],
      ['c.js', 1, 1, 'reviewer', 'low', 'nuovo'],
      ['src/a.js', 4, 4, 'reviewer', 'medium', 'quattro'],
    ], 'importati come commenti, con il codice citato dal worktree');
    assert.match(rev[0].text, /^Maiuscole perse\n\nChi legge «due» non lo trova più\n\nCorrezione suggerita: Torna alle minuscole$/);
    await refresh();
    assert.strictEqual(task().review.length, 3, 'importati una volta sola');
    assert.ok(f.posted.some(m => m.type === 'toast' && /Revisione di «Coupon»: 3 rilievi/.test(m.text)));

    // scarta il secondo, invia gli altri all'agente con l'invio di sempre
    await f.send({ type: 'action', action: 'reviewRemove', project: repo, id: t0.id, arg: rev[1].id });
    assert.deepStrictEqual(task().review.map(c => c.file), ['src/a.js', 'src/a.js']);
    await f.send({ type: 'action', action: 'reviewSend', project: repo, id: t0.id });
    const line = agent.sent.pop();
    const m = /leggi (\.maat\/studio\/reviews\/[\w-]+\.md)/.exec(line);
    assert.ok(m, line);
    const md = fs.readFileSync(path.join(t0.worktree, m[1]), 'utf8');
    assert.match(md, /## 1\. src\/a\.js:2-3 · dal revisore, gravità alta\n\n```js\nDUE\ntre\n```\n\nMaiuscole perse/);
    assert.match(md, /## 2\. src\/a\.js:4 · dal revisore, gravità media/);
    assert.ok(!md.includes('c.js'), 'lo scartato non parte');

    // una seconda revisione: nessun difetto
    term.dispose();
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    const st2 = await SR.getState(repo, t0.id);
    assert.notStrictEqual(st2.id, st.id);
    fs.writeFileSync(path.join(t0.worktree, ...SR.outRel(st2.id).split('/')), good([]));
    await refresh();
    assert.strictEqual(task().secondReview.label, 'Nessun difetto trovato');
  } finally { close(); }
});

test('pannello: risultato non valido segnalato senza rompere niente; sessione chiusa senza risultato; mai durante un\'unione', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n' });
  const { f, refresh, close } = boot(repo);
  try {
    const t0 = await startedTask(f, repo);
    const task = () => last(f).projects[0].tasks.find(x => x.id === t0.id);
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    const st = await SR.getState(repo, t0.id);
    const out = path.join(t0.worktree, ...SR.outRel(st.id).split('/'));
    fs.writeFileSync(out, '{"schema": "maat-studio/review@1", "verdict": ');
    await refresh();
    assert.strictEqual(task().secondReview.state, 'running', 'appena scritto e a metà: si aspetta');
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(out, old, old);
    await refresh();
    assert.strictEqual(task().secondReview.state, 'malformed');
    assert.match(task().secondReview.label, /^Risultato della revisione non valido: non è JSON valido/);
    assert.deepStrictEqual(task().review, [], 'nessun commento importato');

    // chiusa senza scrivere niente
    f.terminals.find(x => x.creationOptions.env && x.creationOptions.env.MAAT_STUDIO_TASK === `r:${t0.id}`).dispose();
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    const term2 = f.terminals[f.terminals.length - 1];
    assert.strictEqual(term2.creationOptions.env.MAAT_STUDIO_TASK, `r:${t0.id}`);
    term2.dispose();
    assert.ok(await until(async () => (await SR.getState(repo, t0.id)).state === 'failed'), 'segnata fallita alla chiusura');
    await refresh();
    assert.strictEqual(task().secondReview.label, 'La revisione si è chiusa senza scrivere il risultato.');

    // un'unione in corso: nessuna revisione
    const n = f.terminals.length;
    const held = await M.claimBusy(repo, 'merge', 'prova');
    assert.ok(held.ok);
    try {
      await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
      assert.strictEqual(f.terminals.length, n, 'nessun terminale durante un\'unione');
      assert.ok(f.shown.some(s => /si sta unendo in questo momento/.test(s)), f.shown.join('\n'));
      assert.strictEqual((await SR.getState(repo, t0.id)).state, 'failed', 'lo stato di prima resta');
    } finally { held.release(); }
    const tb = await M.claimBusy(repo, `task-${t0.id}`, 'prova');
    try {
      await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
      assert.strictEqual(f.terminals.length, n, 'nemmeno durante l\'unione o la rimozione di quella task');
    } finally { tb.release(); }
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, n + 1, 'finita l\'unione, parte');
  } finally { close(); }
});

test('raccolta del risultato: una volta sola, anche chiamata due volte (due finestre)', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\ndue\n' });
  const t = { id: 'tx', title: 'X', worktree: repo, base: 'main', st: 'run' };
  await SR.setState(repo, 'tx', { id: 'v9', state: 'running', engine: 'claude', at: Date.now() });
  const out = path.join(repo, ...SR.outRel('v9').split('/'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, good([{ file: 'a.js', line: 2, severity: 'low', title: 'T', scenario: 'S' }]));
  const a = await SR.collect(repo, t);
  const b = await SR.collect(repo, t, { final: true });
  assert.deepStrictEqual([a.state, b.state, b.count], ['done', 'done', 1]);
  const list = await RV.comments(repo, 'tx');
  assert.deepStrictEqual(list.map(c => [c.file, c.code, c.by]), [['a.js', 'due', 'reviewer']], 'un commento solo');
});

test('task senza modifiche: niente da rivedere, nessuna sessione', async () => {
  const { repo } = repoWith({ 'a.txt': 'a\n' });
  const { f, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Vuota', mode: 'change', start: 'go' } });
    const t0 = last(f).projects[0].tasks.find(x => x.title === 'Vuota');
    const n = f.terminals.length;
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, n);
    assert.ok(f.shown.some(s => /non ha ancora modifiche rispetto a main/.test(s)));
    assert.strictEqual(await SR.getState(repo, t0.id), null);
  } finally { close(); }
});

test('pannello: stato della revisione, rilievo «dal revisore» con «Scarta», bottoni «Secondo parere» e «Apri la pull request»', () => {
  const vm = require('vm');
  const I = require('../media/i18n');
  const ctx = { L: I.L, esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), tipAttr: () => '', ago: () => 'ora' };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'review.js'), 'utf8') + '\n;this.out = { reviewBox, reviewHint, prButton };', ctx);
  const { reviewBox, reviewHint, prButton } = ctx.out;
  const t = { id: 't1', base: 'main', worktree: '/w', st: 'run', secondReview: { state: 'done', label: '1 rilievo', count: 1, invalid: 2 }, review: [
    { id: 'c1', file: 'src/a.js', line: 2, endLine: 3, side: 'work', code: 'x', text: 'Totale negativo', sent: null, by: 'reviewer', severity: 'high' },
  ] };
  const h = reviewBox({}, t);
  assert.match(h, /data-second-review="done"[^>]*>🔎 1 rilievo · 2 rilievi non validi ignorati/);
  assert.match(h, /dal revisore · alta/);
  assert.match(h, /data-act="reviewRemove" data-id="t1" data-arg="c1"[^>]*>Scarta</);
  assert.match(reviewBox({}, { ...t, secondReview: { state: 'running', label: 'Revisione in corso…' } }), /⏳ Revisione in corso…/);
  assert.match(reviewBox({}, { ...t, secondReview: { state: 'malformed', label: 'Risultato della revisione non valido: x' } }), /color:var\(--red\)[^>]*>⚠️ Risultato della revisione non valido/);
  assert.match(reviewHint({ review: [], secondReview: { state: 'running', label: 'Revisione in corso…' } }), /Revisione in corso…/);
  const b = prButton(t);
  assert.match(b, /data-act="prDescription"/);
  assert.match(b, /data-act="secondReview" data-id="t1"[^>]*>Secondo parere</);
  assert.match(b, /data-act="openPr" data-id="t1"[^>]*>Apri la pull request</);
  assert.match(prButton({ ...t, pr: { number: 12, url: 'https://github.com/a/b/pull/12' } }), />Aggiorna la PR #12</);
  const merged = prButton({ ...t, st: 'merged' });
  assert.ok(!/secondReview|openPr/.test(merged), 'task unita: solo la descrizione');
});
