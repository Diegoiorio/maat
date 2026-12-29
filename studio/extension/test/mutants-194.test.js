'use strict';
require('./lang-it');
// 0.19.4: test che uccidono mutazioni sopravvissute alla revisione della qualità dei test. Ognuno passa con il codice
// com'è e fallisce se si toglie (o si allarga) la guardia che nomina: commit rifiutati da DEV (anche dopo un nuovo
// avvio, per «Unisci» e per l'unione automatica), verifica del commit unito (incerto = non provato), pulizia delle
// cartelle temporanee rimaste, riconoscimento dei comandi di produzione, resoconto di un agente, stato non verificabile.
// Git vero, comandi di test veri, VS Code e Claude finti; nessuna pubblicazione vera (i comandi scrivono in un file).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const bgRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-mu-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = process.env.MAAT_STUDIO_CLAUDE_PROJECTS || path.join(bgRoot, 'projects'); // mai i trascritti veri
process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const AT = require('../lib/attribution');
const C = require('../lib/combine');
const DD = require('../lib/deploy-detect');
const SS = require('../lib/sessions');
const M = require('../lib/model');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
// la cartella temporanea come la scrive git (macOS: /var/folders → /private/var/folders)
const TMP = fs.realpathSync(os.tmpdir());
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-mu-')));
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
function gitRepo(root = tmp()) {
  const repo = path.join(root, 'r');
  fs.mkdirSync(repo); sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
const commit = (repo, file, text) => { fs.writeFileSync(path.join(repo, file), text); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', file); return sh(repo, 'rev-parse', 'HEAD'); };

// ---------- 1. verifyCommit: solo «rossi già presenti» provati valgono; incerto o senza riferimento no ----------

const SUITES = [{ name: 'Test', command: 'node t.js', enabled: true }];
// una prova finta per commit (nessun comando eseguito): sha → esito delle suite
const fakeRun = bySha => async (repo, sha) => ({ baseSha: sha, suites: bySha[sha] || [] });
const red = (extra = {}) => ({ name: 'Test', ok: false, tail: '\u2716 vecchia\n  Error: vecchia rotta\n# fail 1\n', failed: 1, passed: 3, code: 1, ...extra });

test('A8: commit unito con la suite che esce in un altro modo (incerto): non provato, ok falso', async () => {
  const { repo } = gitRepo();
  const before = commit(repo, 'b.txt', 'b\n');
  const merged = commit(repo, 'c.txt', 'c\n');
  // stessi falliti, ma il commit unito esce con 2 invece di 1: non si sa se è colpa dell'unione o dell'ambiente
  const v = await AT.verifyCommit(repo, merged, before, SUITES, { run: fakeRun({ [merged]: [red({ code: 2 })], [before]: [red()] }) });
  assert.strictEqual(v.kind, 'uncertain', JSON.stringify(v));
  assert.strictEqual(v.ok, false, 'un confronto incerto non porta il commit su DEV: ' + JSON.stringify(v));
  // anche tempo scaduto sul commit unito
  const merged2 = commit(repo, 'd.txt', 'd\n');
  const v2 = await AT.verifyCommit(repo, merged2, before, SUITES, { run: fakeRun({ [merged2]: [red({ timedOut: true })], [before]: [red()] }) });
  assert.deepStrictEqual([v2.kind, v2.ok], ['uncertain', false], JSON.stringify(v2));
  // conservazione: gli stessi rossi, stessa uscita ⇒ preesistenti, ok
  const merged3 = commit(repo, 'e.txt', 'e\n');
  const v3 = await AT.verifyCommit(repo, merged3, before, SUITES, { run: fakeRun({ [merged3]: [red()], [before]: [red()] }) });
  assert.deepStrictEqual([v3.kind, v3.ok], ['preexisting', true], JSON.stringify(v3));
});

test('A8b: commit unito rosso senza il commit di prima, o senza suite: incerto, ok falso', async () => {
  const { repo } = gitRepo();
  const merged = commit(repo, 'b.txt', 'b\n');
  const v = await AT.verifyCommit(repo, merged, null, SUITES, { run: fakeRun({ [merged]: [red()] }) });
  assert.deepStrictEqual({ ok: v.ok, kind: v.kind }, { ok: false, kind: 'uncertain' });
  const merged2 = commit(repo, 'c.txt', 'c\n');
  const v2 = await AT.verifyCommit(repo, merged2, sh(repo, 'rev-parse', 'HEAD~1'), SUITES, { run: fakeRun({}) }); // nessuna suite eseguita
  assert.deepStrictEqual({ ok: v2.ok, kind: v2.kind }, { ok: false, kind: 'uncertain' });
  // conservazione: verde senza il commit di prima ⇒ ok
  const merged3 = commit(repo, 'd.txt', 'd\n');
  const v3 = await AT.verifyCommit(repo, merged3, null, SUITES, { run: fakeRun({ [merged3]: [{ name: 'Test', ok: true, tail: '3 passed', code: 0 }] }) });
  assert.deepStrictEqual({ ok: v3.ok, kind: v3.kind }, { ok: true, kind: 'green' });
});

// ---------- 2. cleanStale: solo cartelle di Maat Studio, nella cartella temporanea, di processi finiti ----------

const deadPid = () => { let d = 999999; while ((() => { try { process.kill(d, 0); return true; } catch (e) { return e.code === 'EPERM'; } })()) d--; return d; };
// una cartella registrata come worktree del repository
function addWt(repo, dir) { fs.rmSync(dir, { recursive: true, force: true }); sh(repo, 'worktree', 'add', '-q', '--detach', dir, 'main'); return dir; }
const wtList = repo => sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).map(l => path.normalize(l.slice(9)));
function dropWt(repo, dir) { try { sh(repo, 'worktree', 'remove', '--force', dir); } catch { /* già tolta */ } fs.rmSync(dir, { recursive: true, force: true }); }

test('C2b, C5, C7: la cartella di questo processo, una senza pid recente e una che non è di Maat Studio restano; una senza pid vecchia di un giorno no', { timeout: 60000 }, async () => {
  const { repo } = gitRepo();
  const dead = deadPid(), tag = Math.random().toString(36).slice(2, 8);
  const own = addWt(repo, path.join(TMP, `maat-studio-insieme-${process.pid}-own${tag}`)); // in uso da questo processo
  const recent = addWt(repo, path.join(TMP, `maat-unione-recente${tag}`)); // senza pid (prima della 0.19.4), di adesso
  const old = addWt(repo, path.join(TMP, `maat-unione-vecchia${tag}`)); // senza pid, di due giorni fa
  const foreign = addWt(repo, path.join(TMP, `lavoro-${dead}-${tag}`)); // un worktree di qualcun altro, con un numero nel nome
  const twoDays = (Date.now() - 48 * 3600 * 1000) / 1000;
  fs.utimesSync(old, twoDays, twoDays);
  try {
    const gone = (await C.cleanStale(repo)).map(p => path.normalize(p));
    assert.deepStrictEqual(gone, [path.normalize(old)], 'solo quella senza pid e vecchia: ' + gone.join(', '));
    for (const d of [own, recent, foreign]) {
      assert.ok(fs.existsSync(d), 'tolta per sbaglio: ' + d);
      assert.ok(wtList(repo).includes(path.normalize(d)), 'voce git tolta per sbaglio: ' + d);
    }
  } finally { for (const d of [own, recent, old, foreign]) dropWt(repo, d); }
});

test('C4: una cartella col nome di quelle di Maat Studio ma fuori dalla cartella temporanea del sistema resta', { timeout: 60000 }, async () => {
  // il repository di prova sta sotto la cartella temporanea: la cartella va in una sua sottocartella, non direttamente lì
  const { root, repo } = gitRepo();
  const dead = deadPid();
  const outside = addWt(repo, path.join(root, 'cartelle', `maat-studio-insieme-${dead}-fuori1`));
  const inside = addWt(repo, path.join(TMP, `maat-studio-insieme-${dead}-dentro${Math.random().toString(36).slice(2, 8)}`));
  try {
    const gone = (await C.cleanStale(repo)).map(p => path.normalize(p));
    assert.ok(fs.existsSync(outside), 'tolta una cartella fuori dalla cartella temporanea del sistema');
    assert.ok(wtList(repo).includes(path.normalize(outside)));
    assert.deepStrictEqual(gone, [path.normalize(inside)], 'conservazione: quella nella cartella temporanea, di un processo finito, si toglie');
  } finally { dropWt(repo, outside); dropWt(repo, inside); }
});

// ---------- 3. deploy-detect: commenti, messaggi, riferimenti seguiti e non, prod da ogni ramo di devRiskInfo ----------

const proj = (files) => { const d = path.join(tmp(), 'p'); fs.mkdirSync(d); for (const [k, v] of Object.entries(files)) put(d, k, typeof v === 'string' ? v : JSON.stringify(v)); return d; };

test('D3b: un commento in fondo a una riga non dice dove si pubblica', () => {
  assert.strictEqual(DD.bodyEnv('rsync -a dist/ staging:/srv/app # mai production qui'), 'dev');
  assert.strictEqual(DD.bodyEnv('vercel deploy --yes # niente --prod'), null);
  const d = proj({ 'script/pubblica.sh': 'rsync -a dist/ staging:/srv/app # non production\n' });
  assert.strictEqual(DD.devRisk(d, 'bash script/pubblica.sh'), null);
  // conservazione: un # dentro le virgolette non è un commento
  assert.strictEqual(DD.bodyEnv('curl -d "nota # live" https://example.com'), 'prod');
});

test('D3c: i messaggi (echo, printf) di uno script per DEV non lo fanno di produzione', () => {
  const body = 'echo "deploying to production"\nprintf "verso production\\n"\nrsync -a dist/ staging:/srv/app\n';
  assert.strictEqual(DD.bodyEnv(body), 'dev');
  const d = proj({ 'script/deploy-dev.sh': body });
  assert.strictEqual(DD.devRisk(d, 'bash script/deploy-dev.sh'), null);
});

test('D4d: uno script richiamato che compila (build:prod) non si segue: quello che contiene non conta', () => {
  const d = proj({ 'package.json': { name: 'x', scripts: { 'deploy:dev': 'npm run build:prod && netlify deploy --alias staging', 'build:prod': 'node tools/genera.js --target production' } } });
  assert.strictEqual(DD.devRisk(d, 'npm run deploy:dev'), null);
  assert.ok(!/genera\.js/.test(DD.expandText(d, 'npm run deploy:dev')), DD.expandText(d, 'npm run deploy:dev'));
});

test('D4e: uno script richiamato con un nome da compilazione che però pubblica (build:upload) si segue', () => {
  const d = proj({ 'package.json': { name: 'x', scripts: { 'deploy:dev': 'npm run build:upload', 'build:upload': 'node tools/up.js --target production' } } });
  assert.match(DD.expandText(d, 'npm run deploy:dev'), /up\.js --target production/);
  assert.strictEqual(DD.devRisk(d, 'npm run deploy:dev'), 'prod');
});

test('D4f: i prerequisiti di un obiettivo del Makefile si seguono, anche con un nome neutro', () => {
  const d = proj({ Makefile: 'deploy-dev: upload\n\t@echo fatto\n\nupload:\n\tvercel --prod\n' });
  assert.match(DD.expandText(d, 'make deploy-dev'), /vercel --prod/);
  assert.strictEqual(DD.devRisk(d, 'make deploy-dev'), 'prod');
});

test('D4g: uno script fuori dal progetto (.. o percorso assoluto) non si legge', () => {
  const root = tmp();
  const d = path.join(root, 'p'); fs.mkdirSync(d);
  fs.writeFileSync(path.join(root, 'fuori.sh'), 'vercel --prod\n');
  assert.strictEqual(DD.expandText(d, 'bash ../fuori.sh'), '');
  // (0.19.4, MAAT-06: uno script fuori dal progetto non si legge, e per questo non si sa che cosa pubblica: ambiguo, cioè
  // una conferma al salvataggio; prima null, «niente da dire»)
  assert.strictEqual(DD.devRisk(d, 'bash ../fuori.sh'), 'ambiguous');
  const abs = path.join(root, 'fuori.sh').replace(/\\/g, '/');
  assert.strictEqual(DD.devRisk(d, `bash ${abs}`), 'ambiguous');
  // conservazione: lo stesso script dentro il progetto si legge
  fs.writeFileSync(path.join(d, 'dentro.sh'), 'vercel --prod\n');
  assert.strictEqual(DD.devRisk(d, 'bash dentro.sh'), 'prod');
});

test('D7b: comando riconosciuto solo come di produzione (fly deploy), senza parole di produzione: prod', () => {
  const d = proj({ 'fly.toml': 'app = "negozio"\n' });
  assert.strictEqual(DD.bodyEnv('fly deploy'), null, 'il testo da solo non dice niente');
  assert.strictEqual(DD.devRisk(d, 'fly deploy'), 'prod');
});

test('D7c: comando dal testo neutro che fa eseguire uno script di produzione non riconosciuto per nome: prod', () => {
  const d = proj({ 'script/pubblica.sh': 'vercel --prod\n' });
  assert.strictEqual(DD.bodyEnv('bash script/pubblica.sh'), null);
  assert.strictEqual(DD.devRisk(d, 'bash script/pubblica.sh'), 'prod');
});

// ---------- 4. sessions: il resoconto di un agente in background è la sua consegna ----------

let nSess = 0;
function session(lines) {
  const cwd = path.join(bgRoot, 'wt' + (++nSess));
  const dir = path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 's' + nSess + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  SS._reset();
  return SS.read(cwd);
}
const ago = s => new Date(Date.now() - s * 1000).toISOString();
const asst = (s, content, stop = 'tool_use') => ({ type: 'assistant', timestamp: ago(s), message: { id: 'm' + Math.random(), model: 'claude-opus-5-5', content, stop_reason: stop } });
const user = (s, content) => ({ type: 'user', timestamp: ago(s), message: { role: 'user', content } });
const liveTask = live => ({ st: 'run', alive: true, todo: [], status: {}, live, activity: null });

test('S2b: <agent-message from="…"> senza <status> né parole di fine chiude l\'agente in background che l\'ha mandato', () => {
  const launch = [
    asst(300, [{ type: 'tool_use', id: 'tuA', name: 'Task', input: { description: 'Revisore', prompt: 'rivedi', subagent_type: 'general-purpose', run_in_background: true } }]),
    user(299, [{ type: 'tool_result', tool_use_id: 'tuA', content: 'Async agent launched successfully. agentId: ag7 (use it to send messages)' }]),
  ];
  const L0 = session(launch);
  assert.strictEqual(L0.bg.length, 1, 'l\'agente è in corso: ' + JSON.stringify(L0.bg));
  const L = session([...launch, user(100, '<agent-message from="ag7">Ecco il resoconto della revisione: due rilievi.</agent-message>')]);
  assert.deepStrictEqual(L.bg, [], 'il resoconto è la consegna: l\'agente non è più in corso');
  // conservazione: un avviso dello stesso agente con uno stato intermedio non lo chiude
  const L2 = session([...launch, user(100, '<agent-message from="ag7"><task-notification><task-id>ag7</task-id><status>running</status></task-notification></agent-message>')]);
  assert.strictEqual(L2.bg.length, 1, JSON.stringify(L2.bg));
});

// ---------- 5. model: stato non verificabile, ma Claude Code dice che aspetta te (idle_prompt) ----------

test('M3: comando vecchio senza prova di vita, conversazione ferma e idle_prompt dopo l\'ultima riga: non «non verificabile»', () => {
  const lines = [
    asst(40 * 60, [{ type: 'tool_use', id: 'tuq', name: 'Bash', input: { command: 'npx vitest run', description: 'Suite q', run_in_background: true } }]),
    user(40 * 60 - 1, [{ type: 'tool_result', tool_use_id: 'tuq', content: 'Command running in background with ID: q1.' }]),
    asst(40 * 60 - 5, [{ type: 'text', text: 'Ho lanciato la suite.' }], 'end_turn'),
  ];
  const L = session(lines);
  const t = { ...liveTask(L), askHook: { type: 'idle_prompt', at: L.lastAt, message: 'Claude is waiting for your input' } };
  M._liveExtras(t);
  assert.ok(t.bgUnknown, 'nessuna prova di vita');
  assert.ok(!/non verificabile/.test(String(t.now || '')), 'Claude Code dice che aspetta te: ' + t.now);
  assert.strictEqual(M.viewOf(t), 'wait');
  // tocca a te con il motivo vero: il turno finito di Claude, con le sue ultime parole (waitsYou), non il solo
  // «Aspetta un tuo messaggio» dell'aggancio che arriverebbe dopo un «non verificabile» poi coperto
  assert.strictEqual(t.waitsYou, 'Ho lanciato la suite.');
  assert.strictEqual(t.halt, null);
  // conservazione: senza idle_prompt è «non verificabile»
  const t2 = liveTask(session(lines)); M._liveExtras(t2);
  assert.match(String(t2.now || ''), /non verificabile/);
  assert.strictEqual(M.viewOf(t2), 'unsure');
});

// ---------- 6. commit rifiutati da DEV: mai riferimento dei «rossi già presenti» (anche dopo un nuovo avvio) ----------

const lastModel = f => f.posted.filter(m => m.type === 'model').pop().data;
// store: lo stato globale dell'estensione (ctx.globalState), condiviso fra due avvii se lo si passa di nuovo
function setup(t, config = {}, again = null, store = new Map(), prep = null) {
  const root = again ? again.root : tmp();
  const repo = path.join(root, 'negozio');
  if (!again) {
    fs.mkdirSync(repo);
    sh(root, 'init', '-q', '-b', 'main', repo);
    sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
    fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
    sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  }
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true }, config);
  const outText = [];
  f.vscode.window.createOutputChannel = () => ({ appendLine: l => outText.push(String(l) + '\n'), append: l => outText.push(String(l)), show() {}, dispose() {} });
  if (prep) prep(f);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => { store.set(k, v); } } });
  let closed = false;
  const close = () => { if (closed) return; closed = true; try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } };
  t.after(close);
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => lastModel(f).projects[0].tasks.find(x => x.id === id);
  // attesa a tempo (non a giri: ogni aggiornamento può durare): ms al più
  const wait = async (ok, what, ms = 90000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) { await sleep(50); await refresh(); } assert.ok(ok(), what + '\n' + f.shown.join('\n')); };
  return { root, repo, f, answers, refresh, status, cmd, log, pubs, task, wait, close, store, out: () => outText.join('') };
}
// again: un nuovo avvio sullo stesso progetto, con le impostazioni già salvate (comando dei test e di DEV)
async function start(E, { dev = true, again = false } = {}) {
  if (!again) await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
async function newTask(E, title) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = lastModel(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}
const shownAny = (E, re) => E.f.shown.some(s => re.test(String(s)));
const green = (E, T) => () => { const x = E.task(T.id); return x && x.testState === 'fresh' && x.lastTest && x.lastTest.ok; };
const NOT_PRESENT = /non valgono come già presenti/;

// Il commit unito di «Rossa» rifiutato da DEV (come C2-9): verde da sola, poi la stessa suite rifatta rossa mentre
// confermi «Unisci». I test diventano rossi solo con il file della task (rossa.txt) e il segnale: da lì in poi ogni
// commit che contiene rossa.txt ha gli stessi rossi del commit rifiutato. others: task da creare prima dell'unione.
async function refusedFirst(t, E, others = []) {
  const flag = path.join(tmp(), 'rosso');
  process.env.MAAT_T_ROSSO = flag;
  t.after(() => { delete process.env.MAAT_T_ROSSO; });
  fs.writeFileSync(path.join(E.repo, 't.js'), "const fs = require('fs'); if (fs.existsSync(process.env.MAAT_T_ROSSO || '-') && fs.existsSync('rossa.txt')) { console.log('\\u2716 rossa'); console.log('  Error: rossa'); console.log('# fail 1'); process.exitCode = 1; } else console.log('3 passed');\n");
  sh(E.repo, 'commit', '-q', '-am', 'test col segnale');
  await start(E);
  const T = await newTask(E, 'Rossa');
  const more = [];
  for (const title of others) more.push(await newTask(E, title));
  for (const x of [T, ...more]) E.status(x.worktree, { step: 'done', state: 'done' });
  await E.refresh();
  for (const x of [T, ...more]) await E.wait(green(E, x), 'verde da sola: ' + x.title);
  E.answers.push({ match: /^Unire «Rossa» in main/, reply: async () => {
    fs.writeFileSync(flag, '1');
    await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: S.DEFAULT_SUITE });
    return 'Unisci';
  } });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
  assert.strictEqual(E.answers.length, 0, 'la conferma di «Unisci» è stata chiesta');
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  await E.wait(() => shownAny(E, /il commit unito \(\w+\) non ha superato i test: DEV non parte da solo/) || E.pubs().length > 0, 'un esito dopo l\'unione');
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito con l\'ultima corsa rossa');
  const head = sh(E.repo, 'rev-parse', 'main');
  assert.ok(((E.store.get('maatStudio.refusedHeads') || {})[E.repo] || []).includes(head), 'commit rifiutato nello stato globale');
  return { T, more, head };
}

test('E3 + E3b: commit rifiutato da DEV, nuovo avvio con lo stesso stato globale, poi «Unisci» di un\'altra task con gli stessi rossi: DEV non parte da solo', { timeout: 300000 }, async t => {
  const store = new Map();
  const E = setup(t, { autoMerge: false, autoFixTests: false }, null, store);
  const { more: [T2], head } = await refusedFirst(t, E, ['Seconda']);
  // un nuovo avvio (come dopo un riavvio di VS Code): il rifiuto resta solo nello stato globale
  E.close();
  const E2 = setup(t, { autoMerge: false, autoFixTests: false }, E, store);
  await start(E2, { dev: false, again: true });
  assert.ok(((await S.loadSettings(E2.repo)).deploy || {}).dev, 'il comando di DEV è ancora salvato');
  await E2.wait(green(E2, T2), 'Seconda verde (non contiene rossa.txt)');
  E2.answers.push({ match: /^Unire «Seconda» in main/, reply: 'Unisci' });
  await E2.f.send({ type: 'action', action: 'merge', project: E2.repo, id: T2.id });
  assert.strictEqual(E2.answers.length, 0, 'la conferma di «Unisci» è stata chiesta');
  await E2.wait(() => E2.task(T2.id).st === 'merged', 'Seconda unita');
  assert.strictEqual(sh(E2.repo, 'rev-parse', 'main^1'), head, 'unita sopra il commit rifiutato');
  // il commit unito ha i rossi di quello rifiutato (rossa.txt + segnale): «già presenti» solo in un commit rifiutato
  const warned = () => shownAny(E2, /il commit unito \(\w+\) non ha superato i test: DEV non parte da solo/);
  await E2.wait(() => warned() || E2.pubs().length > 0, 'un esito dopo l\'unione');
  await sleep(1500);
  assert.deepStrictEqual(E2.pubs(), [], 'DEV è partito da solo con i rossi di un commit che aveva rifiutato');
  assert.ok(warned());
  assert.match(E2.out(), NOT_PRESENT);
});

test('E3c: unione automatica di una task con gli stessi rossi del commit rifiutato da DEV (su cui è partita): DEV non parte da solo', { timeout: 300000 }, async t => {
  const E = setup(t, { autoMerge: false, autoFixTests: false });
  const { head } = await refusedFirst(t, E);
  // da qui l'unione automatica: la task parte dal commit rifiutato, i suoi rossi ci sono anche lì (preesistenti)
  E.f.vscode._config.autoMerge = true;
  const T3 = await newTask(E, 'Terza');
  E.status(T3.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T3.id).st === 'merged', 'Terza unita da sola (rossi non suoi)');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main^1'), head, 'unita sopra il commit rifiutato');
  const warned = () => shownAny(E, /«Terza» unita in main, ma il commit unito non ha esattamente il codice provato: DEV non parte da solo/);
  await E.wait(() => warned() || E.pubs().length > 0, 'un esito dopo l\'unione');
  await sleep(1500);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito da solo con i rossi di un commit che aveva rifiutato');
  assert.ok(warned());
  assert.match(E.out(), NOT_PRESENT);
});

// ---------- 7. barra di stato: lo stato non verificabile conta fra quelle da guardare ----------

test('E16: una task al lavoro con stato dei comandi in background non verificabile accende il numero «da guardare» della barra', { timeout: 120000 }, async t => {
  const items = [];
  const E = setup(t, { autoMerge: false }, null, new Map(), f => { f.vscode.window.createStatusBarItem = () => { const it = { show() {}, hide() {}, dispose() {} }; items.push(it); return it; }; });
  await start(E, { dev: false });
  const T = await newTask(E, 'Lunga');
  E.status(T.worktree, { step: 'impl', state: 'running' });
  // il trascritto della sessione della task: un comando partito 40 min fa, senza avviso di fine, turno finito da allora
  const sid = E.task(T.id).sessionId || 'sessione-lunga';
  const dir = path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(T.worktree));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, sid + '.jsonl'), [
    asst(40 * 60, [{ type: 'tool_use', id: 'tuz', name: 'Bash', input: { command: 'npx vitest run', description: 'Suite z', run_in_background: true } }]),
    user(40 * 60 - 1, [{ type: 'tool_result', tool_use_id: 'tuz', content: 'Command running in background with ID: z1.' }]),
    asst(40 * 60 - 5, [{ type: 'text', text: 'Ho lanciato la suite.' }], 'end_turn'),
  ].map(l => JSON.stringify(l)).join('\n') + '\n');
  SS._reset();
  const view = () => (E.task(T.id) || {}).view;
  await E.wait(() => view() === 'unsure', 'stato non verificabile: ' + JSON.stringify({ view: view(), alive: (E.task(T.id) || {}).alive }), 20000);
  const bar = items.find(it => /Maat/.test(it.text || ''));
  assert.ok(bar, items.map(it => it.text).join(' | '));
  assert.match(bar.text, /\$\(warning\) 1\b/, 'la task non verificabile non conta nella barra: ' + bar.text);
  assert.ok(bar.backgroundColor, 'barra non evidenziata');
});

// ---------- 8. punto di ripristino di un turno partito da solo: il lucchetto si aspetta al più 15 s ----------

test('T1c: punto automatico con il lucchetto tenuto da un\'altra finestra: si rinuncia dopo circa 15 s, non dopo un minuto', { timeout: 120000 }, async t => {
  const A = require('../lib/actions');
  const G = require('../lib/git');
  const TL = require('../lib/timeline-host');
  const { repo } = gitRepo();
  const task = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  const saved = { tries: process.env.MAAT_STUDIO_CP_TRIES, lock: process.env.MAAT_STUDIO_CP_LOCK_MS };
  process.env.MAAT_STUDIO_CP_TRIES = '1'; delete process.env.MAAT_STUDIO_CP_LOCK_MS;
  t.after(() => { for (const [k, v] of [['MAAT_STUDIO_CP_TRIES', saved.tries], ['MAAT_STUDIO_CP_LOCK_MS', saved.lock]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const busy = path.join(await G.commonDir(repo), 'maat-studio', 'busy', `cp-${task.id}.json`);
  fs.mkdirSync(path.dirname(busy), { recursive: true });
  fs.writeFileSync(busy, JSON.stringify({ pid: process.ppid, at: Date.now(), what: 'punti di ripristino', token: 'altra' })); // un'altra finestra viva
  t.after(() => fs.rmSync(busy, { force: true }));
  const lines = [];
  const host = TL.create({ vscode: {}, post() {}, busy: (_, fn) => fn(), alive: () => true, out: { appendLine: l => lines.push(l) }, findTask: () => ({}), baseScheme: 'x', UserError: Error });
  const t0 = Date.now();
  const r = await host.checkpointBefore({ ...task, st: 'run' }, 'resume', '', { auto: true });
  const ms = Date.now() - t0;
  assert.strictEqual(r && r.outcome, 'failed', JSON.stringify(r));
  assert.ok(ms >= 14000 && ms < 30000, `rinuncia dopo ${ms} ms (atteso circa 15 s)`);
});

// Difetto trovato con questi test e corretto (testedTrees): dopo «Unisci» il contenuto già provato bastava per DEV anche
// quando la prova erano rossi «già presenti» nel commit che DEV aveva rifiutato (testVerdict.baseSha = il commit
// rifiutato). Contro il commento di REFUSED_KEY («mai riferimento dei rossi già presenti per l'unione dopo»).
test('DIFETTO-K: «Unisci» di una task partita dal commit rifiutato, rossa solo dei suoi rossi: DEV non parte da solo', { timeout: 300000 }, async t => {
  const E = setup(t, { autoMerge: false, autoFixTests: false });
  const { head } = await refusedFirst(t, E);
  const T4 = await newTask(E, 'Quarta');
  E.status(T4.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => { const x = E.task(T4.id); return x && x.testState === 'fresh' && x.lastTest && !x.lastTest.ok && x.testVerdict && x.testVerdict.kind === 'preexisting'; }, 'rossa, rossi già presenti in main');
  E.answers.push({ match: /^Unire «Quarta» in main/, reply: 'Unisci' });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T4.id });
  assert.strictEqual(E.answers.length, 0, 'la conferma di «Unisci» è stata chiesta');
  await E.wait(() => E.task(T4.id).st === 'merged', 'Quarta unita');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main^1'), head);
  const warned = () => shownAny(E, /DEV non parte da solo/);
  await E.wait(() => warned() || E.pubs().length > 0, 'un esito dopo l\'unione');
  await sleep(1500);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito da solo con i rossi di un commit che aveva rifiutato\n' + E.out().split('\n').filter(l => /───|DEV/.test(l)).join('\n'));
});
