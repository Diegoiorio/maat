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

test('pannello: la revisione parte in sola lettura su una copia del worktree, i rilievi diventano commenti «dal revisore» con il codice, si scartano e si inviano', async () => {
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
    const st0 = await SR.getState(repo, t0.id);
    assert.notStrictEqual(term.creationOptions.cwd, t0.worktree, 'non nel worktree della task');
    assert.strictEqual(term.creationOptions.cwd, st0.copy, 'nella copia');
    assert.ok(path.basename(st0.copy).startsWith(SR.COPY_PREFIX));
    assert.strictEqual(term.creationOptions.env.MAAT_STUDIO_TASK, `r:${t0.id}`);
    // gli agganci delle richieste nel terminale, nella copia: mai quelli che riscrivono lo stato della task
    const [s0, s1] = term.creationOptions.shellArgs;
    assert.strictEqual(s0, '--settings');
    const hk = JSON.parse(fs.readFileSync(s1, 'utf8')).hooks;
    assert.ok(hk.Notification && !hk.Stop, 'Notification sì, Stop (lo stato) no');
    assert.strictEqual(term.creationOptions.env.MAAT_STUDIO_WT, st0.copy, 'scrivono nella copia, non nel worktree della task');
    const st = await SR.getState(repo, t0.id);
    assert.strictEqual(st.state, 'running');
    assert.strictEqual(st.engine, 'claude', 'Codex non pronto: lo stesso motore, in una sessione nuova');
    const arg = term.creationOptions.shellArgs.slice(2).join(' ');
    assert.match(arg, /^\/maat:review /, 'Claude Code con Maat installato: /maat:review');
    assert.ok(arg.includes(SR.outRel(st.id)));
    const diff = fs.readFileSync(path.join(st.copy, ...SR.diffRel(st.id).split('/')), 'utf8');
    assert.ok(!fs.existsSync(path.join(t0.worktree, ...SR.diffRel(st.id).split('/'))), 'nel worktree della task non si scrive niente');
    assert.match(diff, /^-due$/m, 'il diff contiene le modifiche non ancora in un commit');
    assert.match(diff, /^\+DUE$/m);
    assert.match(diff, /c\.js/, 'anche i file nuovi');
    assert.match(fs.readFileSync(path.join(st.copy, ...SR.briefRel(st.id).split('/')), 'utf8'), /## Richiesta\n\nCoupon/);
    assert.ok(!sh(st.copy, 'status', '--porcelain').includes('.maat'), 'i file del revisore restano fuori da git');
    assert.strictEqual(fs.readFileSync(path.join(st.copy, 'src', 'a.js'), 'utf8'), 'uno\nDUE\ntre\nquattro\n', 'la copia ha anche le modifiche non in un commit');
    assert.strictEqual(agent.sent.length, 0, 'nessun messaggio all\'agente della task');
    assert.strictEqual(fs.readFileSync(path.join(t0.worktree, '.maat', 'status.json'), 'utf8').length, status0, 'stato della task invariato');
    const task = () => last(f).projects[0].tasks.find(x => x.id === t0.id);
    await refresh();
    assert.strictEqual(task().secondReview.label, 'Revisione in corso…');
    // il revisore chiede il permesso di scrivere il file dei rilievi: il pannello lo vede (aggancio nella copia)
    const prj = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-srp-')), SS = require('../lib/sessions');
    process.env.MAAT_STUDIO_CLAUDE_PROJECTS = prj;
    try {
      fs.mkdirSync(path.join(prj, SS.encodeCwd(st0.copy)), { recursive: true });
      fs.writeFileSync(path.join(prj, SS.encodeCwd(st0.copy), 'r.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() - 20000).toISOString(), message: { id: 'm1', content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: path.join(st0.copy, '.maat', 'studio', 'x.json'), content: '{}' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n');
      fs.mkdirSync(path.join(st0.copy, '.maat', 'studio'), { recursive: true });
      fs.writeFileSync(path.join(st0.copy, '.maat', 'studio', 'ask.json'), JSON.stringify({ message: 'Claude needs your permission to use Write', notification_type: 'permission_prompt' }));
      SS._reset(); await refresh();
      const lv = task().secondReview.live;
      assert.ok(lv && lv.ask && lv.ask.kind === 'perm', 'la richiesta del revisore, con i pulsanti');
      assert.strictEqual(lv.view, 'wait');
      const before = term.keys.length;
      await f.send({ type: 'action', action: 'reviewAskAnswer', project: repo, id: t0.id, arg: 'yes@' + lv.ask.at });
      assert.deepStrictEqual(term.keys.slice(before), [['1', false]], '«Sì» al terminale del revisore');
      assert.strictEqual(agent.keys.length, 0, 'mai all\'agente della task');
      fs.rmSync(path.join(st0.copy, '.maat', 'studio', 'ask.json'));
    } finally { delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS; SS._reset(); }
    // un secondo clic mentre gira: nessuna seconda sessione
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, nTerm + 1);

    // il risultato arriva: tre rilievi validi (uno fuori dal worktree scartato)
    fs.writeFileSync(path.join(st.copy, ...SR.outRel(st.id).split('/')), good([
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

    // la sessione del revisore è ancora aperta: la copia resta finché il terminale non si chiude
    assert.ok(fs.existsSync(st.copy));
    // una seconda revisione: nessun difetto
    term.dispose();
    assert.ok(await until(() => !fs.existsSync(st.copy)), 'terminale chiuso: copia tolta');
    assert.ok(!sh(repo, 'worktree', 'list').includes(SR.COPY_PREFIX), 'e tolta anche dall\'elenco dei worktree');
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    const st2 = await SR.getState(repo, t0.id);
    assert.notStrictEqual(st2.id, st.id);
    fs.writeFileSync(path.join(st2.copy, ...SR.outRel(st2.id).split('/')), good([]));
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
    const out = path.join(st.copy, ...SR.outRel(st.id).split('/'));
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

test('due avvii insieme (pannello e vista ad albero): una revisione sola, e la sua copia resta', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n', 'b.txt': 'b\n' });
  const { f, close } = boot(repo);
  try {
    const t0 = await startedTask(f, repo);
    const n = f.terminals.length;
    await Promise.all([
      f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id }),
      f.vscode._cmds['maatStudio.secondReview']({ project: repo, id: t0.id }),
    ]);
    assert.strictEqual(f.terminals.length, n + 1, 'un revisore solo');
    const st = await SR.getState(repo, t0.id);
    assert.strictEqual(f.terminals[n].creationOptions.cwd, st.copy);
    assert.ok(fs.existsSync(st.copy), 'la copia del revisore c\'è ancora');
  } finally { close(); }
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
  assert.match(h, /data-second-review="done"[^>]*>⌕ 1 rilievo · 2 rilievi non validi ignorati/);
  assert.match(h, /dal revisore · alta/);
  assert.match(h, /data-act="reviewRemove" data-id="t1" data-arg="c1"[^>]*>Scarta</);
  assert.match(reviewBox({}, { ...t, secondReview: { state: 'running', label: 'Revisione in corso…' } }), /◔ Revisione in corso…/);
  assert.match(reviewBox({}, { ...t, secondReview: { state: 'malformed', label: 'Risultato della revisione non valido: x' } }), /color:var\(--red\)[^>]*>⚠ Risultato della revisione non valido/);
  assert.match(reviewHint({ review: [], secondReview: { state: 'running', label: 'Revisione in corso…' } }), /Revisione in corso…/);
  const b = prButton(t);
  assert.match(b, /data-act="prDescription"/);
  assert.match(b, /data-act="secondReview" data-id="t1"[^>]*>Secondo parere</);
  assert.match(b, /data-act="openPr" data-id="t1"[^>]*>Apri la pull request</);
  assert.match(prButton({ ...t, pr: { number: 12, url: 'https://github.com/a/b/pull/12' } }), />Aggiorna la PR #12</);
  const merged = prButton({ ...t, st: 'merged' });
  assert.ok(!/secondReview|openPr/.test(merged), 'task unita: solo la descrizione');
});

// ---------- stato rivisto, revisione superata, righe dei rilievi, sola lettura garantita ----------
const G = require('../lib/git');
const outIn = st => path.join(st.copy, ...SR.outRel(st.id).split('/'));
const task0 = (f, id) => last(f).projects[0].tasks.find(x => x.id === id);
const reviewerTerm = (f, id) => f.terminals.filter(x => x.creationOptions.env && x.creationOptions.env.MAAT_STUDIO_TASK === `r:${id}`).pop();

test('righe di un rilievo nel codice di adesso: spostate dalle righe aggiunte o tolte sopra, mai attaccate a righe cambiate', () => {
  const H = text => require('../lib/marks').parseHunks(text);
  assert.deepStrictEqual(SR.relocate([], 4, 6), { line: 4, endLine: 6 }, 'niente cambiato');
  assert.deepStrictEqual(SR.relocate(H('@@ -0,0 +1,2 @@'), 4, 6), { line: 6, endLine: 8 }, 'due righe in cima');
  assert.deepStrictEqual(SR.relocate(H('@@ -1,2 +0,0 @@'), 4, 6), { line: 2, endLine: 4 }, 'due righe tolte sopra');
  assert.deepStrictEqual(SR.relocate(H('@@ -2 +2,3 @@'), 4, 6), { line: 6, endLine: 8 }, 'una riga sopra diventa tre');
  assert.deepStrictEqual(SR.relocate(H('@@ -9 +9 @@'), 4, 6), { line: 4, endLine: 6 }, 'cambiata sotto: niente');
  assert.deepStrictEqual(SR.relocate(H('@@ -6,0 +7 @@'), 4, 6), { line: 4, endLine: 6 }, 'aggiunta subito dopo il tratto');
  assert.deepStrictEqual(SR.relocate(H('@@ -3,0 +4 @@'), 4, 6), { line: 5, endLine: 7 }, 'aggiunta subito prima del tratto');
  assert.strictEqual(SR.relocate(H('@@ -5 +5 @@'), 4, 6), null, 'una riga del tratto cambiata');
  assert.strictEqual(SR.relocate(H('@@ -6 +5,0 @@'), 4, 6), null, 'l\'ultima riga del tratto tolta');
  assert.strictEqual(SR.relocate(H('@@ -3,2 +3 @@'), 4, 6), null, 'un blocco che tocca la prima riga');
  assert.strictEqual(SR.relocate(H('@@ -4,0 +5 @@'), 4, 6), null, 'una riga aggiunta in mezzo al tratto');
  assert.deepStrictEqual(SR.relocate(H('@@ -4,0 +5 @@'), 4, 4), { line: 4, endLine: 4 }, 'tratto di una riga: aggiunta dopo');
});

test('la revisione è legata allo stato esatto rivisto: HEAD, impronta del contenuto, istantanea tenuta da un ref', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n' });
  const { f, close } = boot(repo);
  try {
    const t0 = await startedTask(f, repo);
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    const st = await SR.getState(repo, t0.id);
    assert.strictEqual(st.head, sh(t0.worktree, 'rev-parse', 'HEAD'));
    assert.strictEqual(st.tree, await G.contentTree(t0.worktree), 'l\'impronta delle modifiche non in un commit');
    assert.notStrictEqual(st.snap, st.head, 'con modifiche non in un commit: un\'istantanea propria');
    assert.strictEqual(sh(repo, 'rev-parse', `${st.snap}^{tree}`), st.tree);
    assert.strictEqual(sh(repo, 'rev-parse', SR.refOf(t0.id, st.id)), st.snap, 'il ref tiene l\'istantanea');
    assert.strictEqual(sh(st.copy, 'rev-parse', 'HEAD'), st.snap, 'la copia è sull\'istantanea');
    assert.strictEqual(sh(st.copy, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', 'in detached HEAD');
    assert.strictEqual(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: t0.worktree, encoding: 'utf8' }).split('\n').filter(Boolean).sort().join('|'), ' M src/a.js|?? c.js', 'worktree e indice della task intatti');
    assert.strictEqual(st.pid, process.pid);
  } finally { close(); }
});

test('sola lettura garantita: le scritture del revisore restano nella copia; se il worktree della task cambia, la revisione non si accetta', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n' });
  const { f, refresh, close } = boot(repo);
  try {
    const t0 = await startedTask(f, repo);
    // 1. il revisore scrive (e fa un commit) nella sua copia: il worktree della task non cambia, la revisione vale
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    let st = await SR.getState(repo, t0.id);
    fs.writeFileSync(path.join(st.copy, 'src', 'a.js'), 'rovinato\n');
    sh(st.copy, '-c', 'user.email=r@x', '-c', 'user.name=R', 'commit', '-qam', 'revisore');
    fs.writeFileSync(outIn(st), good([{ file: 'src/a.js', line: 2, severity: 'high', title: 'Maiuscole', scenario: 'S' }]));
    await refresh();
    assert.strictEqual(task0(f, t0.id).secondReview.state, 'done');
    assert.strictEqual(fs.readFileSync(path.join(t0.worktree, 'src', 'a.js'), 'utf8'), 'uno\nDUE\ntre\nquattro\n', 'il file della task non è cambiato');
    assert.strictEqual(task0(f, t0.id).review[0].code, 'DUE', 'il codice citato è quello rivisto, non quello che il revisore ha scritto dopo');
    reviewerTerm(f, t0.id).dispose();
    assert.ok(await until(() => !fs.existsSync(st.copy)));
    await f.send({ type: 'action', action: 'reviewRemove', project: repo, id: t0.id, arg: task0(f, t0.id).review[0].id });

    // 2. durante la revisione cambia un file del worktree della task: non accettata, nessun rilievo importato
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    st = await SR.getState(repo, t0.id);
    fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'uno\nDUE\ntre\nquattro\ncinque\n');
    fs.writeFileSync(outIn(st), good([{ file: 'src/a.js', line: 2, severity: 'high', title: 'T', scenario: 'S' }]));
    await refresh();
    let sr = task0(f, t0.id).secondReview;
    assert.strictEqual(sr.state, 'rejected');
    assert.match(sr.label, /^Revisione non accettata: il codice della task è cambiato durante la revisione \(src\/a\.js\)\. Rifai la revisione a task ferma\.$/);
    assert.deepStrictEqual(task0(f, t0.id).review, [], 'nessun rilievo entra');
    assert.ok(f.posted.some(m => m.type === 'toast' && /Revisione non accettata/.test(m.text)), 'lo si dice');
    reviewerTerm(f, t0.id).dispose();
    assert.ok(await until(() => !fs.existsSync(st.copy)), 'copia tolta anche così');

    // 3. un commit nel ramo della task durante la revisione (stesso contenuto): non accettata nemmeno
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    st = await SR.getState(repo, t0.id);
    sh(t0.worktree, 'commit', '-q', '--allow-empty', '-m', 'di nascosto');
    fs.writeFileSync(outIn(st), good([]));
    await refresh();
    sr = task0(f, t0.id).secondReview;
    assert.strictEqual(sr.state, 'rejected');
    assert.match(sr.label, /\(nuovi commit\)/);
    // 4. chiusa senza risultato mentre il codice è cambiato: si dice che è cambiato
    reviewerTerm(f, t0.id).dispose();
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    st = await SR.getState(repo, t0.id);
    fs.writeFileSync(path.join(t0.worktree, 'nuovo.txt'), 'x\n');
    reviewerTerm(f, t0.id).dispose();
    assert.ok(await until(async () => (await SR.getState(repo, t0.id)).state !== 'running'));
    assert.strictEqual((await SR.getState(repo, t0.id)).state, 'rejected');
    assert.match((await SR.getState(repo, t0.id)).error, /nuovo\.txt/);
  } finally { close(); }
});

test('revisione superata: il pannello lo dice con «Rifai la revisione»; i rilievi si spostano sulle righe di adesso o diventano «non più collocabili»', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n', 'b.js': 'b1\nb2\n' });
  const { f, refresh, close } = boot(repo);
  try {
    const t0 = await startedTask(f, repo); // src/a.js = uno DUE tre quattro, c.js = nuovo
    fs.writeFileSync(path.join(t0.worktree, 'b.js'), 'b1\nB2\nb3\nb4\n');
    await f.send({ type: 'action', action: 'secondReview', project: repo, id: t0.id });
    const st = await SR.getState(repo, t0.id);
    fs.writeFileSync(outIn(st), good([
      { file: 'src/a.js', line: 3, endLine: 4, severity: 'high', title: 'Fondo', scenario: 'S1' },
      { file: 'src/a.js', line: 2, severity: 'medium', title: 'Due', scenario: 'S2' },
      { file: 'b.js', line: 4, severity: 'low', title: 'B4', scenario: 'S3' },
      { file: 'c.js', line: 1, severity: 'low', title: 'C', scenario: 'S4' },
    ]));
    await refresh();
    const view = () => task0(f, t0.id);
    const at = () => Object.fromEntries(view().review.map(c => [c.text.split('\n')[0], [c.line, c.endLine, !!c.unplaced]]));
    assert.strictEqual(view().secondReview.stale, false, 'appena rivista: non superata');
    assert.deepStrictEqual(at(), { Fondo: [3, 4, false], Due: [2, 2, false], B4: [4, 4, false], C: [1, 1, false] });

    // due righe in cima a src/a.js, la riga 2 di b.js cambiata, c.js tolto
    fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'zero\nmezzo\nuno\nDUE\ntre\nquattro\n');
    fs.writeFileSync(path.join(t0.worktree, 'b.js'), 'b1\nBB\nb3\nb4\n');
    fs.unlinkSync(path.join(t0.worktree, 'c.js'));
    await refresh();
    assert.strictEqual(view().secondReview.stale, true);
    assert.strictEqual(view().secondReview.staleFiles, 3);
    assert.deepStrictEqual(at(), { Fondo: [5, 6, false], Due: [4, 4, false], B4: [4, 4, false], C: [1, 1, true] }, 'spostati; quello del file tolto non più collocabile');
    assert.strictEqual(view().review.find(c => c.text.startsWith('Fondo')).code, 'tre\nquattro', 'il codice citato resta quello rivisto, ora alle righe 5-6');
    // ora cambia proprio la riga commentata: «Due» non si attacca a un'altra riga
    fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'zero\nmezzo\nuno\nDue!\ntre\nquattro\n');
    await refresh();
    assert.deepStrictEqual(at(), { Fondo: [5, 6, false], Due: [2, 2, true], B4: [4, 4, false], C: [1, 1, true] }, 'righe della versione rivista, segnate');

    // nel pannello: la riga «superata» con il bottone, il rilievo segnato
    const vm = require('vm');
    const ctx = { L: require('../media/i18n').L, esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), tipAttr: () => '', ago: () => 'ora' };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'review.js'), 'utf8') + '\n;this.out = { reviewBox };', ctx);
    const h = ctx.out.reviewBox({}, view());
    assert.match(h, /data-second-review-stale="1">⚠ Revisione superata: 3 file sono cambiati dopo la revisione\. <button class="btn small ghost" data-act="secondReview" data-id="[^"]+"[^>]*>Rifai la revisione</);
    assert.strictEqual((h.match(/data-unplaced="1"/g) || []).length, 2);

    // l'invio riallinea subito (anche senza un aggiornamento) e dice all'agente quali righe non si ritrovano
    fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'meno\nzero\nmezzo\nuno\nDue!\ntre\nquattro\n');
    await f.send({ type: 'action', action: 'reviewSend', project: repo, id: t0.id });
    const agent = f.terminals.find(x => x.creationOptions.cwd === t0.worktree);
    const rel = /leggi (\.maat\/studio\/reviews\/[\w-]+\.md)/.exec(agent.sent.pop())[1];
    const md = fs.readFileSync(path.join(t0.worktree, rel), 'utf8');
    assert.match(md, /## \d\. src\/a\.js:6-7 · dal revisore, gravità alta\n/, 'spostato di un\'altra riga prima di partire');
    assert.match(md, /## \d\. src\/a\.js:2 · dal revisore, gravità media \(righe della versione rivista: il codice è cambiato e non si ritrovano più, cerca il codice citato\)/);
    assert.match(md, /## \d\. c\.js:1 · dal revisore, gravità bassa \(righe della versione rivista/);
    assert.match(md, /## \d\. b\.js:4 · dal revisore, gravità bassa\n/);

    // tornato com'era: non più superata
    fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'uno\nDUE\ntre\nquattro\n');
    fs.writeFileSync(path.join(t0.worktree, 'b.js'), 'b1\nB2\nb3\nb4\n');
    fs.writeFileSync(path.join(t0.worktree, 'c.js'), 'nuovo\n');
    await refresh();
    assert.strictEqual(view().secondReview.stale, false);
  } finally { close(); }
});

test('Codex rivede con la sandbox che scrive solo nella copia; Claude Code senza argomenti in più', async () => {
  assert.deepStrictEqual(SR.sandboxArgs('codex'), ['--sandbox', 'workspace-write']);
  assert.deepStrictEqual(SR.sandboxArgs('claude'), []);
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'UNO\n');
  const t = { id: 'tc', title: 'X', worktree: repo, base: 'main', st: 'run' };
  class UE extends Error {}
  const r = await SR.prepare(repo, t, { engine: 'codex', maat: true, UserError: UE });
  assert.deepStrictEqual(r.args.slice(0, 2), ['--sandbox', 'workspace-write']);
  assert.match(r.args[2], /^Usa la skill «review» del plugin Maat/);
  assert.strictEqual(r.args.length, 3, 'nessun altro argomento: niente token in più');
  const c = await SR.prepare(repo, t, { engine: 'claude', maat: true, UserError: UE });
  assert.strictEqual(c.args.length, 1);
  assert.match(c.args[0], /^\/maat:review /);
  assert.ok(!fs.existsSync(r.cwd), 'la copia della revisione abbandonata si toglie quando ne parte un\'altra');
  await SR.setState(repo, 'tc', { ...(await SR.getState(repo, 'tc')), state: 'failed' });
  await SR.tidy(repo, t);
  assert.ok(!fs.existsSync(c.cwd));
});

test('errori e annullamento: nessuna copia, nessun ref, nessuno stato, nessun terminale', async () => {
  const { root, repo } = repoWith({ 'a.js': 'uno\n' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'UNO\n');
  const t = { id: 'te', title: 'X', worktree: repo, base: 'main', st: 'run' };
  class UE extends Error {}
  const notDir = path.join(root, 'un-file');
  fs.writeFileSync(notDir, '');
  await assert.rejects(SR.prepare(repo, t, { engine: 'claude', UserError: UE, tmpRoot: notDir }), e => e instanceof UE && /Non riesco a preparare la copia del codice per il revisore/.test(e.message));
  assert.strictEqual(await SR.getState(repo, 'te'), null);
  assert.strictEqual(sh(repo, 'for-each-ref', 'refs/maat-studio/reviews/'), '', 'il ref tolto');
  assert.strictEqual(sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length, 1);
  // senza modifiche: niente ref, niente copia
  const { repo: r2 } = repoWith({ 'a.js': 'uno\n' });
  await assert.rejects(SR.prepare(r2, { ...t, worktree: r2 }, { engine: 'claude', UserError: UE }), /non ha ancora modifiche/);
  assert.strictEqual(sh(r2, 'for-each-ref', 'refs/maat-studio/'), '');
  assert.strictEqual(sh(r2, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length, 1);
  // scelta del motore annullata: niente
  const opened = [];
  const h = SR.host({
    vscode: { window: { showQuickPick: async () => undefined } }, post: () => {}, refresh: async () => {}, ready: () => ({ claude: true, codex: true }), currentEngine: () => 'claude', engLabel: x => x,
    alive: () => null, maatFor: () => ({}), openTerminal: (...a) => opened.push(a), agentExe: () => 'claude', UserError: UE,
  });
  await h.start({ repo }, t);
  assert.deepStrictEqual(opened, []);
  assert.strictEqual(await SR.getState(repo, 'te'), null);
  assert.strictEqual(sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length, 1);
});

test('due finestre: la revisione avviata in un\'altra finestra ancora aperta non si chiude da qui; di una finestra chiusa sì', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'UNO\n');
  const t = { id: 'tw', title: 'X', worktree: repo, base: 'main', st: 'run' };
  class UE extends Error {}
  const r = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    const st = await SR.getState(repo, 'tw');
    await SR.setState(repo, 'tw', { ...st, pid: other.pid, at: Date.now() - 5 * 60000 }); // avviata 5 minuti fa altrove
    const h = SR.host({ vscode: {}, post: () => {}, refresh: async () => {}, alive: () => null, log: () => {} });
    const p = { repo, tasks: [t] };
    await h.poll(p);
    assert.strictEqual((await SR.getState(repo, 'tw')).state, 'running', 'l\'altra finestra la sta ancora facendo');
    assert.ok(fs.existsSync(r.cwd), 'e la sua copia resta');
    // il risultato arriva: chi lo legge per primo lo importa (una volta sola), la copia la toglie chi l'ha aperta
    fs.writeFileSync(path.join(r.cwd, ...SR.outRel(r.id).split('/')), good([{ file: 'a.js', line: 1, severity: 'low', title: 'T', scenario: 'S' }]));
    await h.poll(p);
    assert.strictEqual((await SR.getState(repo, 'tw')).state, 'done');
    assert.ok(fs.existsSync(r.cwd), 'la sessione dell\'altra finestra è ancora nella copia');
    other.kill();
    await new Promise(res => other.once('exit', res));
    await h.poll(p);
    assert.ok(!fs.existsSync(r.cwd), 'la finestra non c\'è più: la copia si toglie');
    assert.strictEqual((await RV.comments(repo, 'tw')).length, 1);
    // una revisione rimasta «in corso» di una finestra chiusa: fallita, non per sempre in corso
    const r2 = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
    await SR.setState(repo, 'tw', { ...(await SR.getState(repo, 'tw')), pid: other.pid, at: Date.now() - 5 * 60000 });
    await h.poll(p);
    assert.strictEqual((await SR.getState(repo, 'tw')).state, 'failed');
    assert.ok(!fs.existsSync(r2.cwd));
  } finally { try { other.kill(); } catch { /* già finito */ } }
});

test('due finestre: una revisione nuova non toglie la copia di quella in corso in un\'altra finestra ancora aperta', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'UNO\n');
  const t = { id: 'tx', title: 'X', worktree: repo, base: 'main', st: 'run' };
  class UE extends Error {}
  const r = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    await SR.setState(repo, 'tx', { ...(await SR.getState(repo, 'tx')), pid: other.pid, at: Date.now() - 60000 }); // avviata altrove
    await assert.rejects(SR.prepare(repo, t, { engine: 'claude', UserError: UE }), e => e instanceof UE && /già in corso in un'altra finestra/.test(e.message));
    assert.ok(fs.existsSync(r.cwd), 'la copia su cui lavora il revisore dell\'altra finestra resta');
    const st = await SR.getState(repo, 'tx');
    assert.strictEqual(st.id, r.id, 'e la sua revisione resta quella in corso');
    assert.strictEqual(st.state, 'running');
    // il suo risultato si importa ancora
    fs.writeFileSync(path.join(r.cwd, ...SR.outRel(r.id).split('/')), good([]));
    const h = SR.host({ vscode: {}, post: () => {}, refresh: async () => {}, alive: () => null, log: () => {} });
    await h.poll({ repo, tasks: [t] });
    assert.strictEqual((await SR.getState(repo, 'tx')).state, 'done');
  } finally { try { other.kill(); } catch { /* già finito */ } }
});

test('task tolta, scartata o unita: copia del revisore, voce del worktree, ref e stato si puliscono; revisore aperto qui: prima si chiude il terminale', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'UNO\n');
  class UE extends Error {}
  const wts = () => sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length;
  const toasts = [];
  let open = null;
  const h = SR.host({ vscode: {}, post: m => toasts.push(m.text), refresh: async () => {}, alive: k => (open && open.key === k ? open : null), findTask: () => ({}), log: () => {} });
  // 1. tolta (non c'è più fra le task), nessun revisore aperto
  const t = { id: 'tg', title: 'X', worktree: repo, base: 'main', st: 'run' };
  const r = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
  assert.strictEqual(wts(), 2);
  await h.poll({ repo, tasks: [] });
  assert.ok(!fs.existsSync(r.cwd), 'la copia tolta');
  assert.strictEqual(wts(), 1, 'e la sua voce fra i worktree');
  assert.strictEqual(sh(repo, 'for-each-ref', 'refs/maat-studio/reviews/'), '', 'i ref tolti');
  assert.strictEqual(await SR.getState(repo, 'tg'), null, 'lo stato tolto');
  // 2. tolta con il revisore ancora aperto in questa finestra: si chiude il terminale, la pulizia alla chiusura
  const r2 = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
  let disposed = 0;
  open = { key: SR.termKey('tg'), dispose: () => { disposed++; } };
  await h.poll({ repo, tasks: [] });
  assert.strictEqual(disposed, 1, 'il terminale del revisore si chiude');
  assert.ok(fs.existsSync(r2.cwd), 'la copia resta finché il terminale non è chiuso');
  open = null;
  await h.closed(SR.termKey('tg'));
  assert.ok(!fs.existsSync(r2.cwd));
  assert.strictEqual(wts(), 1);
  assert.strictEqual(sh(repo, 'for-each-ref', 'refs/maat-studio/reviews/'), '');
  assert.strictEqual(await SR.getState(repo, 'tg'), null);
  // 3. in corso in un'altra finestra ancora aperta: la pulisce quella
  const r3 = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    await SR.setState(repo, 'tg', { ...(await SR.getState(repo, 'tg')), pid: other.pid });
    await h.poll({ repo, tasks: [] });
    assert.ok(fs.existsSync(r3.cwd), 'non si toglie la copia di un revisore che lavora altrove');
  } finally { other.kill(); await new Promise(res => other.once('exit', res)); }
  await h.poll({ repo, tasks: [] });
  assert.ok(!fs.existsSync(r3.cwd), 'finestra chiusa: si pulisce');
  assert.strictEqual(await SR.getState(repo, 'tg'), null);
  // 4. unita durante la revisione: lo si dice, poi si pulisce
  const r4 = await SR.prepare(repo, t, { engine: 'claude', UserError: UE });
  await h.poll({ repo, tasks: [{ ...t, merged: true, st: 'merged' }] });
  assert.ok(toasts.some(x => /unita o tolta durante la revisione/.test(x)), toasts.join(' | '));
  assert.ok(!fs.existsSync(r4.cwd));
  assert.strictEqual(wts(), 1);
  assert.strictEqual(sh(repo, 'for-each-ref', 'refs/maat-studio/reviews/'), '');
  assert.strictEqual(await SR.getState(repo, 'tg'), null);
});

test('brief di un diff tagliato: il comando per il resto del diff ha il commit vero, non il segnaposto', () => {
  const b = SR.brief({ id: 'v1', title: 'C', request: 'r', spec: '', base: 'main', branch: 'b', truncated: true, from: 'abc1234' });
  assert.match(b, /per il resto usa git diff abc1234 HEAD\)/);
  assert.ok(!b.includes('${'), 'nessun segnaposto non sostituito');
  assert.match(SR.brief({ id: 'v1', title: 'C', request: 'r', spec: '', base: 'main', branch: 'b', truncated: true }), /git diff main HEAD\)/, 'senza punto di partenza: il ramo base');
});

test('dati di prima: revisione senza stato rivisto e rilievi senza origine restano come sono, senza errori', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\ndue\n' });
  const t = { id: 'to', title: 'X', worktree: repo, base: 'main', st: 'run' };
  await SR.setState(repo, 'to', { id: 'v1', state: 'done', engine: 'claude', at: 1, count: 1 });
  await RV.addComment(repo, 'to', { file: 'a.js', line: 2, text: 'vecchio', code: 'due', by: 'reviewer', severity: 'low', reviewId: 'v1' });
  fs.writeFileSync(path.join(repo, 'a.js'), 'zero\nuno\ndue\n');
  const h = SR.host({ vscode: {}, post: () => {}, refresh: async () => {}, alive: () => null, log: m => { throw new Error(m); } });
  const p = { repo, tasks: [t] };
  await h.poll(p);
  assert.strictEqual(t.secondReview.stale, false, 'senza lo stato rivisto non si sa: nessun avviso');
  assert.deepStrictEqual((await RV.comments(repo, 'to')).map(c => [c.line, c.unplaced]), [[2, undefined]]);
  assert.strictEqual(await h.realign(p, t), 0);
});
