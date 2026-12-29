'use strict';
require('./lang-it');
// 0.19.4, correzioni del secondo ciclo di revisione: un test di regressione per ognuna. Ogni test passa con le correzioni
// e fallisce sul codice di prima (controprova): pubblicazione su DEV che in realtà va in produzione (riconoscimento e
// impronta dello script salvato), calo dei test passati, idle_prompt con l'uscita che si muove, stato non verificabile
// nella casella «Da fare», verdetti scritti da versioni di prima, stop di un comando che non esiste più, commit rifiutati
// ricordati, corsa rossa rifatta mentre confermi «Unisci», nuova prova dopo il codice cambiato durante l'unione.
// Git vero, comandi di test veri, VS Code e Claude finti; nessuna pubblicazione vera (i comandi scrivono in un file).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode, panelVm } = require('./helpers');
const S = require('../lib/studio');
const A = require('../lib/actions');
const AT = require('../lib/attribution');
const DD = require('../lib/deploy-detect');
// (MAAT-01) un test rosso è «lo stesso» solo con lo stesso errore: le uscite d'esempio portano anche l'errore. SIG: le
// firme raccolte su tutta l'uscita (runCommand), uguali da entrambe le parti; PYSEC: la sezione di pytest di un test
// (0.19.5) con la versione delle firme e le due impronte: senza, non si confrontano (incerto)
const SIG = (...names) => Object.fromEntries(names.map(n => [n, { v: require('../lib/fix').SIG_VERSION, h: 'f1a2b3c4d5e6f708', l: 'f1a2b3c4d5e6f708', s: 'AssertionError' }]));
const PYSEC = (head, e) => `________________ ${head} ________________\n\n>       assert x\nE       ${e}\n\n`;
const M = require('../lib/model');

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-c2-')));
const pkg = (dir, scripts) => fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts }));
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

// ---------- 1. deploy-detect: quello che il comando fa eseguire dice dove pubblica ----------

test('C2-1a: comandi per DEV che pubblicano in produzione: si chiede conferma (prod)', () => {
  let d = tmp();
  pkg(d, { 'deploy:dev': 'npm run build:deploy:prod' });
  assert.strictEqual(DD.devRisk(d, 'npm run deploy:dev'), 'prod', 'script DEV che fa «npm run build:deploy:prod»');
  d = tmp();
  put(d, 'Makefile', 'deploy-dev:\n\tmake build deploy ENV=production\n');
  assert.strictEqual(DD.devRisk(d, 'make deploy-dev'), 'prod', 'Makefile «make build deploy ENV=production»');
  d = tmp();
  for (const c of ['mvn clean package deploy -Pproduction', 'rsync -a dist/ deploy@prod.example.com:/srv/www', 'kubectl --context prod-eu apply -f k8s/']) {
    assert.strictEqual(DD.devRisk(d, c), 'prod', `«${c}»`);
    assert.strictEqual(DD.devRiskInfo(d, c).risk, 'prod', `devRiskInfo «${c}»`);
  }
  d = tmp();
  pkg(d, { 'deploy:dev': 'npm run ship', ship: 'vercel --prod --yes' });
  assert.strictEqual(DD.devRisk(d, 'npm run deploy:dev'), 'prod', 'un livello di espansione: deploy:dev → ship → vercel --prod');
  d = tmp();
  put(d, 'Makefile', 'deploy-dev: deploy-prod\n\ndeploy-prod:\n\tnpx vercel --prod --yes\n');
  assert.strictEqual(DD.devRisk(d, 'make deploy-dev'), 'prod', 'Makefile con il prerequisito deploy-prod');
  // ancora produzione: uno script generico che pubblica con NODE_ENV=production non si propone per DEV
  d = tmp();
  pkg(d, { deploy: 'NODE_ENV=production node pub.js' });
  assert.ok(!DD.detect(d).dev.some(x => x.cmd === 'npm run deploy'), 'mai proposto per DEV');
  assert.strictEqual(DD.devRisk(d, 'npm run deploy'), 'prod');
});

test('C2-1b: comandi per DEV che compilano «per la produzione» ma pubblicano su DEV: nessuna conferma', () => {
  let d = tmp();
  put(d, 'scripts/deploy-staging.sh', '#!/bin/sh\nset -e\nexport NODE_ENV=production\nnpm ci\nnpm run build\nrsync -a dist/ staging.example.com:/srv\n');
  assert.notStrictEqual(DD.devRisk(d, 'bash scripts/deploy-staging.sh'), 'prod', 'staging con NODE_ENV=production');
  const st = DD.detect(d).dev.find(x => x.cmd === 'bash scripts/deploy-staging.sh');
  assert.ok(st && !st.prodHint, 'proposto per DEV, non segnato: ' + JSON.stringify(st));
  d = tmp();
  put(d, 'script/deploy-dev.sh', '#!/bin/sh\n# guard: this script must never touch production\ndocker compose -f docker-compose.dev.yml up -d --build\n');
  assert.notStrictEqual(DD.devRisk(d, 'bash script/deploy-dev.sh'), 'prod', 'il commento che nomina production non conta');
  d = tmp();
  pkg(d, { 'deploy:dev': 'NODE_ENV=production node scripts/deploy.js --env dev' });
  assert.notStrictEqual(DD.devRisk(d, 'npm run deploy:dev'), 'prod', 'NODE_ENV=production … --env dev');
  d = tmp();
  put(d, 'Makefile', 'deploy-dev:\n\tRAILS_ENV=production bundle exec rake assets:precompile\n\tcap staging deploy\n');
  assert.notStrictEqual(DD.devRisk(d, 'make deploy-dev'), 'prod', 'RAILS_ENV=production … cap staging deploy');
  assert.notStrictEqual(DD.devRisk(tmp(), 'ng build --configuration production --deploy-url /x/ && firebase deploy -P dev'), 'prod', 'ng build production && firebase deploy -P dev');
});

test('C2-1c: l\'impronta del comando cambia quando cambia il corpo dello script che esegue', () => {
  const d = tmp();
  pkg(d, { 'deploy:dev': 'npm run ship', ship: 'vercel deploy' });
  const a = DD.devRiskInfo(d, 'npm run deploy:dev');
  assert.ok(a.key, 'c\'è un\'impronta');
  assert.strictEqual(DD.devRiskInfo(d, 'npm run deploy:dev').key, a.key, 'stessi file: stessa impronta');
  pkg(d, { 'deploy:dev': 'npm run ship', ship: 'vercel --prod' });
  const b = DD.devRiskInfo(d, 'npm run deploy:dev');
  assert.notStrictEqual(b.key, a.key, 'lo script richiamato è cambiato: impronta diversa');
  assert.strictEqual(b.risk, 'prod');
});

// ---------- 3. attribution: meno passati, stessi falliti ----------

test('C2-3: stessi falliti, 40 → 37 passati: incerto col motivo; 40 → 3: peggiorata (new)', () => {
  const E = (tail, o = {}) => ({ name: 'default', ok: false, tail, code: 1, ...S.summarizeTests(tail), ...o });
  const ref = [E('not ok 1 - somma\n# pass 40\n# fail 1\n')];
  const r = AT.classify([E('not ok 1 - somma\n# pass 37\n# fail 1\n')], ref);
  assert.strictEqual(r.kind, 'uncertain', JSON.stringify(r));
  assert.match((r.why || []).join(' · '), /37 test passati invece di 40/);
  assert.deepStrictEqual(r.fresh, []);
  const r2 = AT.classify([E('not ok 1 - somma\n# pass 3\n# fail 1\n')], ref);
  assert.strictEqual(r2.kind, 'new', JSON.stringify(r2));
  assert.match(r2.fresh.join(' '), /3 passati invece di 40/);
});

// ---------- 4 e 7. comandi in background (trascritto finto) ----------

const bgRoot = tmp();
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = process.env.MAAT_STUDIO_CLAUDE_PROJECTS || path.join(bgRoot, 'projects');
const SS = require('../lib/sessions');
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
const bgLine = (s, k, out) => [
  asst(s, [{ type: 'tool_use', id: 'tu' + k, name: 'Bash', input: { command: 'npm run dev', description: 'Server ' + k, run_in_background: true } }]),
  user(s - 1, [{ type: 'tool_result', tool_use_id: 'tu' + k, content: `Command running in background with ID: ${k}. Output is being written to: ${out}` }]),
];

test('C2-4: comando partito da 40 min con l\'uscita che si muove, turno finito, idle_prompt dopo l\'ultima riga: tocca a te (wait)', () => {
  const out = path.join(bgRoot, 'b.out');
  fs.writeFileSync(out, 'log\n'); // modificato adesso: il server scrive ancora
  const L = session([...bgLine(40 * 60, 'b1', out), asst(40 * 60 - 5, [{ type: 'text', text: 'Il server è partito.' }], 'end_turn')]);
  const t = { ...liveTask(L), askHook: { type: 'idle_prompt', at: Date.now() - 1000, message: 'Claude is waiting for your input' } };
  M._liveExtras(t);
  assert.strictEqual(M.viewOf(t), 'wait', 'idle_prompt con il comando vecchio vince sull\'uscita che si muove');
  // conservazione: senza idle_prompt e partito da 5 min, si aspetta lui
  const L2 = session([...bgLine(5 * 60, 'b2', out), asst(5 * 60 - 5, [{ type: 'text', text: 'Aspetto.' }], 'end_turn')]);
  const t2 = liveTask(L2); M._liveExtras(t2);
  assert.strictEqual(M.viewOf(t2), 'bg');
});

const stopUse = (s, sid, id) => asst(s, [{ type: 'tool_use', id: sid, name: 'KillShell', input: { shell_id: id } }]);
const stopRes = (s, sid, content) => user(s, [{ type: 'tool_result', tool_use_id: sid, content, is_error: true }]);

test('C2-7: stop con l\'errore «No shell found with ID»: il comando non c\'è più, tolto; un altro errore lo lascia', () => {
  let L = session([...bgLine(300, 'abc', '/tmp/x'), stopUse(200, 'st1', 'abc'), stopRes(199, 'st1', 'Error: No shell found with ID abc')]);
  assert.strictEqual(L.bg.length, 0, 'KillShell: «No shell found with ID abc» è la prova che non gira più');
  L = session([...bgLine(300, 'abd', '/tmp/x'), asst(200, [{ type: 'tool_use', id: 'st2', name: 'TaskStop', input: { task_id: 'abd' } }]), stopRes(199, 'st2', 'No shell found with ID abd')]);
  assert.strictEqual(L.bg.length, 0, 'TaskStop, stesso errore');
  L = session([...bgLine(300, 'abe', '/tmp/x'), stopUse(200, 'st3', 'abe'), stopRes(199, 'st3', 'Error: permission denied')]);
  assert.deepStrictEqual(L.bg.map(x => x.text), ['Server abe'], 'errore diverso: resta');
});

// ---------- 5. verdetto di una versione di prima (senza runs) ----------

test('C2-5 (D8-1): verdetto senza runs (scritto da una versione di prima, solo coi nomi): non vale mai, i test si rifanno', () => {
  const v = { tree: 'T1', at: 1000 };
  const req = [{ name: 'unit' }, { name: 'e2e' }];
  assert.strictEqual(M.verdictRunsMatch(v, req, [{ tree: 'T1', at: 900 }, { tree: 'T2', at: 1000 }]), false, 'verdetto della 0.19.3 ancora valido');
  // (MAAT-01) un verdetto di adesso porta v: 'v9' (confronto anche dell'errore); quello della 0.19.4 (v8, solo coi nomi) no
  // (0.19.5) e la versione delle firme con cui è stato calcolato: senza (0.19.4) non vale più
  assert.strictEqual(M.verdictRunsMatch({ ...v, v: 'v9', sig: require('../lib/fix').SIG_VERSION, runs: [{ name: 'unit', at: 900 }, { name: 'e2e', at: 1000 }] }, req, [{ tree: 'T1', at: 900 }, { tree: 'T2', at: 1000 }]), true, 'verdetto di adesso');
  assert.strictEqual(M.verdictRunsMatch({ ...v, v: 'v9', runs: [{ name: 'unit', at: 900 }, { name: 'e2e', at: 1000 }] }, req, [{ tree: 'T1', at: 900 }, { tree: 'T2', at: 1000 }]), false, 'verdetto della 0.19.4 (firme senza versione) ancora valido');
  assert.strictEqual(M.verdictRunsMatch({ ...v, runs: [{ name: 'unit', at: 900 }, { name: 'e2e', at: 1000 }] }, req, [{ tree: 'T1', at: 900 }, { tree: 'T2', at: 1000 }]), false, 'verdetto della 0.19.4 (prima della v9) ancora valido');
  assert.strictEqual(M.verdictRunsMatch(v, req, [{ tree: 'T1', at: 900 }, { tree: 'T2', at: 1001 }]), false, 'una corsa dopo il verdetto');
  assert.strictEqual(M.verdictRunsMatch(v, req, [{ tree: 'T1', at: 1001 }, { tree: 'T1', at: 900 }]), false, 'anche quella con l\'impronta giusta');
  assert.strictEqual(M.verdictRunsMatch(v, req, [{ tree: 'T3', at: 900 }, { tree: 'T2', at: 900 }]), false, 'nessuna suite sul codice del verdetto');
});

// ---------- 6. casella «Da fare»: stato non verificabile ----------

const inboxFixture = () => ({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 40, links: [], events: [], env: [], order: [], drafts: [], sim: {}, tasks: [
  { id: 'u', title: 'Task u', st: 'run', alive: true, view: 'unsure', bgUnknown: [{ text: 'Suite' }], now: 'Stato dei comandi in background non verificabile', at: 1, percent: 40, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: '/r/negozio/.wt/u' },
] }] });
function inboxOf(D) {
  const P = panelVm();
  P.listeners.forEach(f => f({ data: { type: 'model', data: D } }));
  return { P, items: JSON.parse(P.run('JSON.stringify(inboxItems().map(x => ({ kind: x.kind, task: x.task, act: x.act, btn: x.btn })))')) };
}

test('C2-6: una task al lavoro con stato non verificabile compare in «Da fare», con il pulsante del terminale', () => {
  const { items } = inboxOf(inboxFixture());
  const it = items.find(x => x.task === 'u');
  assert.ok(it, 'nella casella: ' + JSON.stringify(items));
  assert.strictEqual(it.kind, 'idle');
  assert.strictEqual(it.act, 'terminal');
  assert.strictEqual(it.btn, 'Terminale');
});

// Difetto trovato (non corretto qui): il numero sull'icona e la striscia dell'attenzione (media/attn.js, lib/attention.js)
// non contano la task «non verificabile» che la casella mostra; board.test.js vuole gli stessi elementi.
test('C2-6b: il numero sull\'icona conta le stesse cose della casella anche per lo stato non verificabile', () => {
  const D = inboxFixture();
  const { P, items } = inboxOf(D);
  assert.strictEqual(P.run('window.MaatAttn.items(projects()).length'), items.length);
  assert.strictEqual(require('../lib/attention').badgeCount(D.projects), items.length);
});

// ---------- 2, 8, 9, 10: l'estensione intera (git vero, VS Code finto) ----------

const lastModel = f => f.posted.filter(m => m.type === 'model').pop().data;
// store: lo stato globale dell'estensione (ctx.globalState), condiviso fra due avvii se lo si passa di nuovo
function setup(t, config = {}, again = null, store = new Map()) {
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
  const wait = async (ok, what, n = 600) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, refresh, status, cmd, log, pubs, task, wait, close, store, out: () => outText.join('') };
}
async function start(E, { tests = 'node t.js', dev = true, devCmd = null } = {}) {
  await S.saveSettings(E.repo, { ...(tests ? { testCommand: tests } : {}) });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: devCmd || E.cmd, url: '' } });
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
const mainFiles = E => sh(E.repo, 'ls-tree', '-r', '--name-only', 'main').split('\n');

// ---------- 2. afterMergeDeploy: lo script del comando di DEV cambiato dopo il salvataggio ----------

// Il comando di DEV esegue uno script della cartella principale (ignorato da git, così l'unione non lo tocca): scrive
// nel registro delle pubblicazioni, e la variabile TARGET dice l'ambiente (dev → prod per simulare il cambio).
function devScript(E, target) {
  fs.writeFileSync(path.join(E.repo, 'deploy-dev.sh'), `TARGET=${target} node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${E.log.replace(/\\/g, '/')}"\n`);
}
async function devFlow(t, { change, dropCheck = false }) {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, '.gitignore'), 'deploy-dev.sh\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ignora lo script');
  devScript(E, 'dev');
  await start(E, { devCmd: 'bash deploy-dev.sh' });
  const s0 = await S.loadSettings(E.repo);
  assert.strictEqual((s0.deploy || {}).dev, 'bash deploy-dev.sh', 'comando salvato senza conferme');
  if (dropCheck) { const s = { ...s0 }; delete s.deployCheck; await S.saveSettings(E.repo, s); } // impostazioni di una versione di prima
  if (change) devScript(E, 'prod');
  await E.refresh();
  const T = await newTask(E, 'Unita');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  return E;
}

test('C2-2a: comando di DEV salvato con lo script per DEV, poi lo script passa alla produzione: dopo l\'unione automatica DEV non parte, avviso con «Pubblica su DEV…»', { timeout: 180000 }, async t => {
  const E = await devFlow(t, { change: true });
  const warned = () => shownAny(E, /DEV non parte da solo: «bash deploy-dev\.sh» potrebbe pubblicare in PRODUZIONE/);
  await E.wait(() => warned() || E.pubs().length > 0, 'un esito dopo l\'unione');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito da solo con lo script che ora indica la produzione');
  assert.ok(E.f.buttons.some(b => /potrebbe pubblicare in PRODUZIONE/.test(b.msg) && b.items.includes('Pubblica su DEV…')), E.f.shown.join('\n'));
});

// ciclo 3 (J1): impostazioni senza deployCheck (la 0.19.3 non ne salvava) con uno script che indica la produzione: il comando
// non è mai stato controllato, DEV non parte da solo (prima: «pubblica come prima», senza nessun controllo)
test('C2-2b: impostazioni senza deployCheck (0.19.3) e script che indica la produzione: DEV non parte da solo, mai controllato', { timeout: 180000 }, async t => {
  const E = await devFlow(t, { change: true, dropCheck: true });
  await E.wait(() => E.pubs().length > 0 || shownAny(E, /mai stato controllato/), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV partito da solo con un comando mai controllato che indica la produzione');
  assert.ok(shownAny(E, /mai stato controllato.*PRODUZIONE/), E.f.shown.join('\n'));
});

test('C2-2c: script del comando di DEV non cambiato: pubblica da solo, senza domande', { timeout: 180000 }, async t => {
  const E = await devFlow(t, { change: false });
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
  assert.ok(!shownAny(E, /PRODUZIONE|Pubblicare su DEV/), E.f.shown.join('\n'));
});

// ---------- 9 e 8. «Unisci» confermato su verdi, la stessa corsa rifatta e rossa prima dell'unione ----------

test('C2-9 + C2-8: corsa rifatta rossa mentre confermi «Unisci»: DEV non parte da solo; il commit rifiutato resta nello stato globale dopo un nuovo avvio', { timeout: 240000 }, async t => {
  // i test diventano rossi (solo con il file della task) quando c'è il segnale: main senza la task resta verde
  const flag = path.join(tmp(), 'rosso');
  process.env.MAAT_T_ROSSO = flag;
  t.after(() => { delete process.env.MAAT_T_ROSSO; });
  const store = new Map();
  const E = setup(t, { autoMerge: false, autoFixTests: false }, null, store);
  fs.writeFileSync(path.join(E.repo, 't.js'), "const fs = require('fs'); if (fs.existsSync(process.env.MAAT_T_ROSSO || '-') && fs.existsSync('rossa.txt')) { console.log('\\u2716 rossa'); console.log('# fail 1'); process.exit(1); } console.log('3 passed');\n");
  sh(E.repo, 'commit', '-q', '-am', 'test col segnale');
  await start(E);
  const T = await newTask(E, 'Rossa');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  const runs0 = (await S.testRuns(E.repo, T.id)).length;
  // un solo ramo: «Unisci» non chiede in quale unire
  E.answers.push({ match: /^Unire «Rossa» in main/, reply: async () => {
    // mentre la conferma è aperta: la stessa suite rifatta sullo stesso codice, rossa
    fs.writeFileSync(flag, '1');
    await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: S.DEFAULT_SUITE });
    return 'Unisci';
  } });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
  assert.strictEqual(E.answers.length, 0, 'la conferma di «Unisci» è stata chiesta');
  const runs = await S.testRuns(E.repo, T.id);
  assert.ok(runs.length > runs0 && !runs[runs.length - 1].ok, 'la corsa rifatta è rossa ' + JSON.stringify({ runs0, runs: runs.map(r => [r.ok, r.at, r.tree]), shown: E.f.shown, answers: E.answers.length }));
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  const warned = () => shownAny(E, /il commit unito \(\w+\) non ha superato i test: DEV non parte da solo/);
  await E.wait(() => warned() || E.pubs().length > 0, 'un esito dopo l\'unione');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito da solo con l\'ultima corsa rossa');
  assert.ok(warned(), E.f.shown.join('\n'));
  // 8: il commit rifiutato è salvato nello stato globale, per progetto
  const head = sh(E.repo, 'rev-parse', 'main');
  const saved = () => (store.get('maatStudio.refusedHeads') || {})[E.repo] || [];
  assert.ok(saved().includes(head), 'commit rifiutato nello stato globale: ' + JSON.stringify([...store.entries()]));
  // un nuovo avvio (come dopo un riavvio di VS Code) con lo stesso stato globale: il ricordo resta
  E.close();
  const E2 = setup(t, { autoMerge: false }, E, store);
  await start(E2, { dev: false });
  assert.ok(saved().includes(head), 'perso dopo il nuovo avvio');
});

// ---------- 10. unione automatica: il codice cambia durante la prova, i test si rifanno ----------

async function movingFlow(t, { testsOff = false } = {}) {
  const E = setup(t);
  await start(E, { dev: false });
  const T = await newTask(E, 'Provata');
  const extra = path.join(T.worktree, 'non-provato.txt');
  const orig = A.mergeTask;
  let written = 0;
  A.mergeTask = (repo, id, check, opts) => orig(repo, id, check && (async () => {
    const why = await check();
    if (!why && !written) { written = Date.now(); if (testsOff) E.f.vscode._config.autoTests = false; fs.writeFileSync(extra, 'scritto dopo la riverifica\n'); }
    return why;
  }), opts);
  t.after(() => { A.mergeTask = orig; });
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => written > 0, 'l\'unione automatica arriva alla riverifica');
  return { E, T, written: () => written };
}

test('C2-10a: unione rifiutata perché il codice della task è cambiato: i test si rifanno da soli e la task si unisce', { timeout: 180000 }, async t => {
  const { E, T, written } = await movingFlow(t);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo i nuovi test', 400);
  const runs = await S.testRuns(E.repo, T.id);
  assert.ok(runs.some(r => (r.at || 0) > written()), 'nessuna nuova corsa dei test dopo il codice cambiato');
  assert.ok(mainFiles(E).includes('non-provato.txt'), 'il file entra, ma dopo una corsa che l\'ha visto');
});

test('C2-10b: stesso caso con i test automatici spenti: si ferma e dice che il codice è cambiato dopo i test', { timeout: 180000 }, async t => {
  const { E, T } = await movingFlow(t, { testsOff: true });
  await E.wait(() => shownAny(E, /il codice della task è cambiato dopo i test/), 'il motivo dello stop', 300);
  assert.ok(shownAny(E, /«Provata» non unita da sola: il codice della task è cambiato dopo i test: rifai i test per unirla\./), E.f.shown.join('\n'));
  assert.notStrictEqual(E.task(T.id).st, 'merged');
});
// ---------- terzo ciclo (D3-F1): il controllo di MAAT-06 vale anche per i nuovi tentativi di DEV ----------
test('C3-1: DEV in attesa del lucchetto, intanto lo script passa alla produzione: il nuovo tentativo non pubblica', { timeout: 180000 }, async t => {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, '.gitignore'), 'deploy-dev.sh\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ignora lo script');
  devScript(E, 'dev');
  await start(E, { devCmd: 'bash deploy-dev.sh' });
  const s0 = await S.loadSettings(E.repo);
  assert.ok(s0.deployCheck && s0.deployCheck.dev, 'impronta salvata');
  // il primo tentativo trova il lucchetto preso (un'altra unione); intanto lo script passa alla produzione
  const orig = M.claimBusy; let first = true;
  M.claimBusy = async (repo, key, what) => {
    if (first && /^deploy dev/.test(String(what))) { first = false; devScript(E, 'prod'); return { ok: false, by: { what: 'merge altra task', pid: process.pid }, here: true }; }
    return orig(repo, key, what);
  };
  t.after(() => { M.claimBusy = orig; });
  const T = await newTask(E, 'Unita');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || shownAny(E, /PRODUZIONE/), 'esito');
  await sleep(1500);
  assert.ok(!first, 'il primo tentativo ha trovato il lucchetto preso');
  assert.deepStrictEqual(E.pubs(), [], 'DEV ha pubblicato da solo con lo script che ora indica la produzione');
  assert.ok(shownAny(E, /PRODUZIONE/), 'lo dice');
});

// ---------- terzo ciclo (D3-F2): niente espressioni lente sui file del progetto ----------
test('C3-2: Makefile e script costruiti per rallentare: il riconoscimento resta veloce', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c3-perf-'));
  try {
    fs.writeFileSync(path.join(d, 'Makefile'), 'deploy-dev:\n\tmake ' + 'a '.repeat(32000) + '=\n');
    let t0 = Date.now(); DD.devRiskInfo(d, 'make deploy-dev'); DD.detect(d);
    const mk = Date.now() - t0;
    fs.unlinkSync(path.join(d, 'Makefile'));
    const body = ' '.repeat(65000) + "x'";
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { 'deploy:dev': body } }));
    t0 = Date.now(); DD.devRiskInfo(d, 'npm run deploy:dev'); DD.detect(d); DD.bodyEnv(body);
    const sp = Date.now() - t0;
    assert.ok(mk < 3000, `Makefile: ${mk} ms`);
    assert.ok(sp < 1000, `spazi: ${sp} ms`);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
// ---------- terzo ciclo (E3): numeri non confrontabili, script parametrizzati, modifiche innocue ----------
test('C3-3: comando di DEV confermato come «di produzione» al salvataggio, poi un commento nello script: DEV parte da solo', { timeout: 180000 }, async t => {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, '.gitignore'), 'deploy-dev.sh\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ignora lo script');
  devScript(E, 'dev');
  await start(E, { devCmd: 'bash deploy-dev.sh' });
  // come se l'avessi salvato confermando «Salva per DEV» con lo script che indica la produzione
  devScript(E, 'prod');
  const info = DD.devRiskInfo(E.repo, 'bash deploy-dev.sh');
  assert.strictEqual(info.risk, 'prod');
  const s = await S.loadSettings(E.repo);
  await S.saveSettings(E.repo, { ...s, deployCheck: { dev: { cmd: 'bash deploy-dev.sh', key: info.key, risk: 'prod' } } });
  fs.appendFileSync(path.join(E.repo, 'deploy-dev.sh'), '# nota: log in /var/log\n');
  assert.strictEqual(DD.devRiskInfo(E.repo, 'bash deploy-dev.sh').key, info.key, 'un commento non cambia l\'impronta');
  await E.refresh();
  const T = await newTask(E, 'Unita');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1 || shownAny(E, /potrebbe pubblicare in PRODUZIONE/), 'esito');
  assert.deepStrictEqual(E.pubs(), ['dev'], E.f.shown.join('\n'));
});

test('C3-4: script parametrizzato, variabili di compilazione in uno script DEV, percorsi Windows e pnpm', () => {
  const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c3-dd-'));
  const ds = [];
  try {
    let d = mk(); ds.push(d); fs.mkdirSync(path.join(d, 'scripts'));
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { 'deploy:dev': 'bash scripts/deploy.sh dev', 'deploy:prod': 'bash scripts/deploy.sh prod' } }));
    fs.writeFileSync(path.join(d, 'scripts', 'deploy.sh'), 'case "$1" in\n dev) rsync a dev.example.com:/x ;;\n prod) vercel --prod ;;\nesac\n');
    // decisione del quarto ciclo (D4-B1): lo script contiene comandi di produzione, quindi per DEV serve la conferma al
    // salvataggio anche con l'argomento «dev» (l'argomento potrebbe scegliere solo come compilare)
    assert.strictEqual(DD.devRisk(d, 'npm run deploy:dev'), 'prod', 'deploy.sh dev con produzione dentro: conferma');
    assert.strictEqual(DD.devRisk(d, 'npm run deploy:prod'), 'prod');
    fs.writeFileSync(path.join(d, 'scripts', 'deploy.sh'), 'if [ "$1" = "dev" ]; then npm run build:dev; else npm run build; fi\nnpx vercel --prod --yes\n');
    assert.strictEqual(DD.devRisk(d, 'npm run deploy:dev'), 'prod', 'l\'argomento sceglie solo la build, la pubblicazione è sempre in produzione');
    d = mk(); ds.push(d); fs.mkdirSync(path.join(d, 'script'));
    fs.writeFileSync(path.join(d, 'script', 'deploy-dev.sh'), 'export NODE_ENV=production\nnpm ci\nnpm run build\nrsync -a dist/ deploy@192.168.1.20:/srv\n');
    assert.strictEqual(DD.devRisk(d, 'bash script/deploy-dev.sh'), null, 'NODE_ENV in uno script DEV');
    d = mk(); ds.push(d); fs.mkdirSync(path.join(d, 'scripts'));
    fs.writeFileSync(path.join(d, 'scripts', 'deploy-dev.ps1'), 'vercel deploy --prod\n');
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { 'deploy:dev': 'vercel deploy --prod' } }));
    for (const c of ['powershell -File .\\scripts\\deploy-dev.ps1', '.\\scripts\\deploy-dev.ps1', 'pnpm deploy:dev', 'cdk deploy Prod*']) assert.strictEqual(DD.devRisk(d, c), 'prod', c);
    d = mk(); ds.push(d);
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { deploy: 'NODE_ENV=production node pub.js' } }));
    assert.deepStrictEqual(DD.detect(d).dev.map(x => x.cmd), [], 'nome generico con NODE_ENV=production: non per DEV');
  } finally { for (const d of ds) fs.rmSync(d, { recursive: true, force: true }); }
});

test('C3-5: task indietro rispetto al ramo (altri test arrivati con altre task): i passati non si confrontano', () => {
  // (MAAT-01) con la firma dell'errore raccolta su tutta l'uscita, uguale da entrambe le parti
  const row = passed => ({ name: 'unit', ok: false, tail: '', names: ['test_x'], sigs: SIG('test_x'), sigsFull: true, failed: 1, passed, code: 1, timedOut: false, truncated: false });
  assert.strictEqual(AT.classify([row(200)], [row(210)], { sameBase: false }).kind, 'preexisting');
  // crollo con la task indietro: nessuna falsa colpa, ma nemmeno «già presenti» (ciclo 5: nel dubbio incerto)
  const behind = AT.classify([row(40)], [row(85)], { sameBase: false });
  assert.strictEqual(behind.kind, 'uncertain', 'nessuna falsa colpa, nessun via libera');
  assert.strictEqual(behind.removed, true);
  assert.strictEqual(AT.classify([row(37)], [row(40)]).kind, 'uncertain', 'stessa base: calo piccolo incerto');
  assert.strictEqual(AT.classify([row(3)], [row(40)]).kind, 'new', 'stessa base: crollo');
});
test('C4-1: comando «di produzione» confermato al salvataggio, poi lo script cambia davvero: DEV non parte da solo', { timeout: 180000 }, async t => {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, '.gitignore'), 'deploy-dev.sh\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ignora lo script');
  devScript(E, 'dev');
  await start(E, { devCmd: 'bash deploy-dev.sh' });
  devScript(E, 'prod');
  const info = DD.devRiskInfo(E.repo, 'bash deploy-dev.sh');
  const s = await S.loadSettings(E.repo);
  await S.saveSettings(E.repo, { ...s, deployCheck: { dev: { cmd: 'bash deploy-dev.sh', key: info.key, risk: 'prod' } } });
  fs.appendFileSync(path.join(E.repo, 'deploy-dev.sh'), 'ssh deploy@prod.example.com restart\n');
  await E.refresh();
  const T = await newTask(E, 'Unita');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || shownAny(E, /potrebbe pubblicare in PRODUZIONE/), 'esito');
  await sleep(1500);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito con uno script di produzione cambiato dopo la conferma');
});
// ---------- quarto ciclo (E4): riepiloghi multipli, esclusioni di dipendenze ----------
// Quinto ciclo (D5): con più riepiloghi i numeri si sommano e si confrontano sempre; nel dubbio incerto o nuovo, mai
// «già presenti» per i soli nomi.
test('C4-2: più riepiloghi nella stessa uscita (monorepo): somme, confronto sempre attivo', () => {
  const vitest = ' Test Files  2 passed (2)\n      Tests  10 passed (10)\n';
  assert.deepStrictEqual([S.summarizeTests(vitest).passed, S.summarizeTests(vitest).failed], [10, null], 'vitest: le righe per file non contano');
  const jest = 'Test Suites: 1 failed, 2 passed, 3 total\nTests:       3 failed, 10 passed, 13 total\n';
  assert.deepStrictEqual([S.summarizeTests(jest).passed, S.summarizeTests(jest).failed], [10, 3]);
  const mocha = '  40 passing (2s)\n  2 pending\n  1 failing\n';
  assert.deepStrictEqual([S.summarizeTests(mocha).passed, S.summarizeTests(mocha).failed], [40, 1]);
  const mono = 'packages/a: Tests  50 passed (50)\npackages/b: Tests  1 failed | 3 passed (4)\npackages/c:  2 failed\n';
  assert.deepStrictEqual([S.summarizeTests(mono).passed, S.summarizeTests(mono).failed], [53, 3], 'pnpm -r: somme');
  const row = tail => ({ name: 'Test', ok: false, tail, names: ['test_x'], sigs: SIG('test_x'), sigsFull: true, code: 1, timedOut: false, truncated: false, ...S.summarizeTests(tail) });
  // stessi pacchetti in ordine diverso: già presenti
  const a = 'packages/a: Tests  50 passed\n', b = 'packages/b: Tests  1 failed | 4 passed\n';
  assert.strictEqual(AT.classify([row(a + b)], [row(b + a)]).kind, 'preexisting');
  // D5-F1: il pacchetto b non arriva al riepilogo con la task (crollo dei passati): nuovo; con la task indietro, incerto
  const base = 'packages/a: Tests  1 failed | 4 passed\npackages/b: Tests  30 passed\n', task = 'packages/a: Tests  1 failed | 4 passed\n';
  assert.strictEqual(AT.classify([row(task)], [row(base)]).kind, 'new');
  const behind = AT.classify([row(task)], [row(base)], { sameBase: false });
  assert.deepStrictEqual([behind.kind, behind.removed], ['uncertain', true], JSON.stringify(behind));
  // D5-F2: falliti che i nomi non coprono (mocha in un pacchetto): incerto o nuovo, mai già presenti
  const t2 = 'packages/a: Tests  1 failed | 4 passed\n  3 passing\n  2 failing\n', b2 = 'packages/a: Tests  1 failed | 4 passed\n  5 passing\n';
  assert.notStrictEqual(AT.classify([row(t2)], [row(b2)]).kind, 'preexisting');
  assert.notStrictEqual(AT.classify([row(t2)], [row(b2)], { sameBase: false }).kind, 'preexisting');
});

test('C5-2: un passo di produzione dopo un echo sulla stessa riga cambia l\'impronta del comando di DEV', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c5-echo-'));
  try {
    fs.mkdirSync(path.join(d, 'script'));
    fs.writeFileSync(path.join(d, 'script', 'publish.sh'), 'rsync -a dist/ web1:/srv/app\n');
    const k0 = DD.devRiskInfo(d, 'bash script/publish.sh');
    fs.appendFileSync(path.join(d, 'script', 'publish.sh'), 'echo "mirror" && rsync -a dist/ deploy@prod.example.com:/srv/app\n');
    const k1 = DD.devRiskInfo(d, 'bash script/publish.sh');
    assert.strictEqual(k1.risk, 'prod');
    assert.notStrictEqual(k1.key, k0.key, 'impronta uguale: DEV partirebbe da solo verso la produzione');
    fs.appendFileSync(path.join(d, 'script', 'publish.sh'), 'echo "fatto"\n# nota\n');
    assert.strictEqual(DD.devRiskInfo(d, 'bash script/publish.sh').key, k1.key, 'un echo da solo e un commento non cambiano l\'impronta');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C4-3: «npm prune --omit=dev» e «bundle config … without development» non dicono DEV', () => {
  const ds = [];
  try {
    let d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c4-dd-')); ds.push(d);
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { deploy: 'npm prune --omit=dev && rsync -a ./ web1:/srv/app' } }));
    let g = DD.detect(d);
    const dv = g.dev.find(x => x.cmd === 'npm run deploy');
    assert.ok(dv && dv.ambiguous, 'generico: ambiguo per DEV, non sicuro ' + JSON.stringify(g));
    assert.ok(g.prod.some(x => x.cmd === 'npm run deploy'), 'resta proposto anche per la produzione');
    assert.strictEqual(DD.devRisk(d, 'npm run deploy'), 'ambiguous', 'avviso al salvataggio');
    d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c4-dd-')); ds.push(d); fs.mkdirSync(path.join(d, 'scripts'));
    fs.writeFileSync(path.join(d, 'scripts', 'deploy.sh'), "bundle config set --local without 'development test'\nbundle install\nrsync -a ./ deploy@app.example.com:/srv/app\n");
    g = DD.detect(d);
    assert.ok(g.dev.find(x => x.cmd === 'bash scripts/deploy.sh').ambiguous, JSON.stringify(g));
    assert.strictEqual(DD.devRisk(d, 'bash scripts/deploy.sh'), 'ambiguous');
  } finally { for (const d of ds) fs.rmSync(d, { recursive: true, force: true }); }
});
test('C5-1: uno script fuori dal progetto con le barre di Windows («..\\fuori.sh») non si legge', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c5-'));
  try {
    const d = path.join(root, 'progetto'); fs.mkdirSync(d);
    fs.writeFileSync(path.join(root, 'fuori.sh'), 'vercel --prod\n');
    assert.strictEqual(DD.expandText(d, 'bash ..\\fuori.sh'), '');
    assert.strictEqual(DD.expandText(d, 'bash ../fuori.sh'), '');
    // (0.19.4, MAAT-06: uno script fuori dal progetto non si legge, e per questo non si sa che cosa pubblica: ambiguo, cioè
    // una conferma al salvataggio; prima null, «niente da dire»)
    assert.strictEqual(DD.devRisk(d, 'bash ..\\fuori.sh'), 'ambiguous');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('C5-3 (E5-F1): le righe per file di vitest e «Snapshots:» di jest non contano come test né come più riepiloghi', () => {
  const vitest = [
    ' ❯ src/a.test.ts (11 tests | 1 failed) 12ms',
    ' ✓ src/b.test.ts (5 tests) 3ms',
    ' Test Files  1 failed | 1 passed (2)',
    '      Tests  1 failed | 15 passed (16)',
  ].join('\n');
  assert.deepStrictEqual(S.summarizeTests(vitest), { passed: 15, failed: 1 });
  const jest = ['Test Suites: 1 failed, 2 passed, 3 total', 'Tests:       2 failed, 30 passed, 32 total', 'Snapshots:   3 passed, 3 total'].join('\n');
  assert.deepStrictEqual(S.summarizeTests(jest), { passed: 30, failed: 2 });
});

test('C5-4 (E5-F2): un test rosso nuovo insieme a un calo dei passati è della task (giri di correzione), non «tolti o saltati»', () => {
  const base = [{ name: 'unit', ok: false, tail: '', failed: 1, passed: 40, code: 1, names: ['vecchio'] }];
  const task = [{ name: 'unit', ok: false, tail: '', failed: 1, passed: 37, code: 1, names: ['nuovo'] }];
  const r = AT.classify(task, base);
  assert.strictEqual(r.kind, 'new');
  assert.deepStrictEqual(r.fresh, ['nuovo']);
  assert.ok(!r.removed);
  // stessi falliti e un calo: resta incerto (tolti o saltati), mai «già presenti»
  const same = AT.classify([{ ...task[0], names: ['vecchio'] }], base);
  assert.strictEqual(same.kind, 'uncertain');
  assert.strictEqual(same.removed, true);
  // fallito nuovo ma elenco del riferimento incompleto: incerto
  const inc = AT.classify(task, [{ ...base[0], failed: 3 }]);
  assert.strictEqual(inc.kind, 'uncertain');
});

// ---------- sesto ciclo (D6, E6): riepiloghi riconosciuti dalla forma della riga e contati su tutta l'uscita ----------
test('C6-1 (E6-B1/B2): log HTTP e messaggi con «N failed» non sono riepiloghi', () => {
  const out = n => ['GET /api/orders/3 200 OK', 'login attempt 1 failed', '  Retry 2 failed', `POST /x ${n} ok`, 'Tests:       1 failed, 10 passed, 11 total'].join('\n');
  assert.deepStrictEqual(S.summarizeTests(out(200)), { passed: 10, failed: 1 });
  assert.deepStrictEqual(S.summarizeTests('= 1 failed, 42 passed, 1 warning in 0.12s ='), { passed: 42, failed: 1 }, 'pytest');
  assert.deepStrictEqual(S.summarizeTests('1 failed, 42 passed in 0.12s'), { passed: 42, failed: 1 }, 'pytest -q');
  assert.deepStrictEqual(S.summarizeTests('@r/a:test:       Tests  1 failed | 4 passed (5)\n@r/b:test: Tests:       7 passed, 7 total'), { passed: 11, failed: 1 }, 'turbo');
  assert.deepStrictEqual(S.summarizeTests('ℹ pass 6\nℹ fail 1'), { passed: 6, failed: 1 }, 'node --test');
  assert.deepStrictEqual(S.summarizeTests('test result: FAILED. 3 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s'), { passed: 3, failed: 1, unnamed: 1 }, 'cargo');
  // pytest con un log «attempt 1 failed» uguale da entrambe le parti, ordine dei worker diverso: già presenti
  const row = tail => ({ name: 'unit', ok: false, tail, names: ['test_login'], sigs: SIG('test_login'), sigsFull: true, code: 1, timedOut: false, truncated: false, ...S.summarizeTests(tail) });
  const a = 'GET /a 200 OK\nlogin attempt 1 failed\n', b = 'GET /b 200 OK\n', end = '=== 1 failed, 42 passed in 1.0s ===\n';
  assert.strictEqual(AT.classify([row(a + b + end)], [row(b + a + end)]).kind, 'preexisting');
});

test('C6-2 (D6-B1): monorepo con molti log, il riepilogo del primo pacchetto esce dalla coda: i numeri contano tutta l\'uscita, il fallito nuovo non è «già presente»', { timeout: 60000 }, async () => {
  const d = tmp();
  try {
    const script = (aFail) => `
const log = s => process.stdout.write(s + '\\n');
${aFail ? "log(' FAIL src/new.test.ts > new regression'); log('packages/a: Tests  1 failed | 29 passed (30)');" : "log('packages/a: Tests  30 passed (30)');"}
for (let i = 0; i < 400; i++) log('packages/b: debug ' + 'x'.repeat(60) + ' ' + i);
log(' FAIL src/old.test.ts > old bug'); log('packages/b: Tests  1 failed | 30 passed (31)');
process.exitCode = 1;`; // non process.exit: sotto carico taglierebbe l'uscita non ancora scritta
    fs.writeFileSync(path.join(d, 'task.js'), script(true));
    fs.writeFileSync(path.join(d, 'base.js'), script(false));
    const t = await S.runCommand(d, 'node task.js'), b = await S.runCommand(d, 'node base.js');
    assert.ok(t.truncated && b.truncated, 'uscite tagliate');
    assert.ok(/packages\/b: Tests  1 failed/.test(t.tail) && !/new regression/.test(t.tail), 'la coda ha l\'ultimo riepilogo e non il primo');
    assert.deepStrictEqual([t.passed, t.failed, b.passed, b.failed], [59, 2, 60, 1], 'numeri su tutta l\'uscita');
    const row = r => ({ name: 'unit', ok: false, tail: r.tail, code: r.code, timedOut: false, truncated: true, ...S.countsOf(r) });
    assert.notStrictEqual(AT.classify([row(t)], [row(b)]).kind, 'preexisting');
    // un esito salvato da una versione precedente (senza i numeri di runCommand): dalla coda
    assert.deepStrictEqual(S.countsOf({ tail: 'Tests:  2 failed, 5 passed' }), { passed: 5, failed: 2 });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C6-3 (D6-B2): uno script di DEV dal nome generico a cui si aggiunge un passo di produzione: DEV non parte da solo', { timeout: 180000 }, async t => {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, '.gitignore'), 'ops/\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ignora ops');
  put(E.repo, 'ops/upload.sh', `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${E.log.replace(/\\/g, '/')}"\nfalse && rsync -a dist/ deploy@staging.example.com:/srv/app\n`);
  await start(E, { devCmd: 'bash ops/upload.sh' });
  const info = DD.devRiskInfo(E.repo, 'bash ops/upload.sh');
  assert.strictEqual(info.risk, null, 'al salvataggio nessun rischio');
  const s = await S.loadSettings(E.repo);
  await S.saveSettings(E.repo, { ...s, deployCheck: { dev: { cmd: 'bash ops/upload.sh', key: info.key, risk: null } } });
  fs.appendFileSync(path.join(E.repo, 'ops', 'upload.sh'), 'false && rsync -a dist/ deploy@prod.example.com:/srv/app\n');
  assert.strictEqual(DD.devRiskInfo(E.repo, 'bash ops/upload.sh').risk, 'ambiguous');
  await E.refresh();
  const T = await newTask(E, 'Unita');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || shownAny(E, /PRODUZIONE/), 'esito');
  await sleep(1500);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito con uno script a cui si è aggiunto un passo di produzione');
});

test('C7-1 (E7): formati di riepilogo di deno, gradle, pnpm -r con lo spazio nel prefisso e yarn workspaces', () => {
  assert.deepStrictEqual(S.summarizeTests('FAILED | 2 passed | 1 failed (15ms)'), { passed: 2, failed: 1, unnamed: 1 }, 'deno');
  assert.deepStrictEqual(S.summarizeTests('ok | 4 passed | 0 failed (9ms)'), { passed: 4, failed: 0 }, 'deno verde');
  assert.deepStrictEqual(S.summarizeTests('3 tests completed, 1 failed'), { passed: null, failed: 1, unnamed: 1 }, 'gradle');
  assert.deepStrictEqual(S.summarizeTests('packages/a test: Tests:       1 failed, 2 passed, 3 total'), { passed: 2, failed: 1 }, 'pnpm -r');
  assert.deepStrictEqual(S.summarizeTests('packages/b test:       Tests  1 failed | 4 passed (5)'), { passed: 4, failed: 1 }, 'pnpm -r con vitest');
  assert.deepStrictEqual(S.summarizeTests('[@s/a]: Tests:       1 failed, 2 passed, 3 total'), { passed: 2, failed: 1 }, 'yarn workspaces foreach');
  assert.deepStrictEqual(S.summarizeTests('GET /api/orders/3 200 OK\nlogin attempt 1 failed'), { passed: null, failed: null }, 'i log restano fuori');
});

// ---------- ottavo ciclo (D8) ----------
test('C8-1 (D8-2): script di DEV con rami per DEV e per la produzione (ambiguo), poi cambia restando ambiguo: DEV non parte da solo', { timeout: 180000 }, async t => {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, '.gitignore'), 'ops/\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ignora ops');
  const body = flags => `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${E.log.replace(/\\/g, '/')}"\ncase "$1" in\n  dev) false && rsync -a ${flags}dist/ deploy@staging.example.com:/srv/app ;;\n  prod) false && rsync -a dist/ deploy@prod.example.com:/srv/app ;;\nesac\n`;
  put(E.repo, 'ops/upload.sh', body(''));
  // (0.19.4, MAAT-06: un comando di DEV ambiguo si salva solo con la conferma, chiesta prima)
  E.answers.push({ match: /ambiente non determinabile/, reply: 'Salva per DEV' });
  await start(E, { devCmd: 'bash ops/upload.sh dev' });
  const info = DD.devRiskInfo(E.repo, 'bash ops/upload.sh dev');
  assert.strictEqual(info.risk, 'ambiguous', 'al salvataggio: ambiguo');
  const s = await S.loadSettings(E.repo);
  await S.saveSettings(E.repo, { ...s, deployCheck: { dev: { cmd: 'bash ops/upload.sh dev', key: info.key, risk: 'ambiguous' } } });
  put(E.repo, 'ops/upload.sh', body('--delete '));
  const after = DD.devRiskInfo(E.repo, 'bash ops/upload.sh dev');
  assert.deepStrictEqual([after.risk, after.key !== info.key], ['ambiguous', true]);
  await E.refresh();
  const T = await newTask(E, 'Unita');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || shownAny(E, /PRODUZIONE/), 'esito');
  await sleep(1500);
  assert.deepStrictEqual(E.pubs(), [], 'DEV è partito con uno script ambiguo cambiato dopo il salvataggio');
});

test('C8-2 (D8-3): prova d\'integrazione salvata da una versione di prima (numeri dalla coda): non si riusa', async () => {
  const d = tmp();
  try {
    sh(d, 'init', '-q', '-b', 'main'); sh(d, 'config', 'user.email', 't@e.x'); sh(d, 'config', 'user.name', 't');
    fs.writeFileSync(path.join(d, 'a.txt'), 'a'); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'a');
    const suites = [{ name: 'Test', command: 'node t.js' }];
    let runs = 0;
    const run = async (repo, into, tasks, s, { file }) => { runs++; const res = { ok: true, key: S.combinedKey(await require('../lib/git').revParse(repo, 'refs/heads/main'), [{ id: 'x', tree: await require('../lib/git').contentTree(d) }], 'main'), config: S.suitesKey(s), suites: [{ name: 'Test', ok: true, code: 0, tail: '' }], counts: 'v9' }; S.writeJson(file, res); return res; }; // 0.19.5 (MAAT-03): una prova senza la suite richiesta è incompleta e non si salva
    const task = { id: 'x', worktree: d };
    await AT.integrate(d, 'main', task, suites, { run });
    assert.strictEqual(runs, 1);
    assert.strictEqual((await AT.integrate(d, 'main', task, suites, { run })).cached, true, 'la prova di adesso si riusa');
    const file = path.join(await S.home(d), 'tests', 'integra-x.json');
    const old = S.readJson(file, null); delete old.counts; S.writeJson(file, old);
    const r = await AT.integrate(d, 'main', task, suites, { run });
    assert.deepStrictEqual([r.cached, runs], [false, 2], 'riusata la prova della versione di prima');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C8-3 (E8): mocha esce col numero dei falliti: 130 rossi già presenti non sono un processo ucciso; 137 senza conteggio sì', () => {
  const names = failed => Array.from({ length: failed || 1 }, (_, i) => `t${i}`);
  const row = (code, failed) => ({ name: 'unit', ok: false, tail: '', names: names(failed), sigs: SIG(...names(failed)), sigsFull: true, failed, passed: 10, code, timedOut: false, truncated: false });
  assert.strictEqual(AT.classify([row(130, 130)], [row(130, 130)]).kind, 'preexisting');
  assert.strictEqual(AT.classify([row(255, 300)], [row(255, 300)]).kind, 'preexisting', 'oltre 255 il codice resta 255');
  assert.strictEqual(AT.classify([row(137, null)], [row(1, 1)]).kind, 'uncertain', 'ucciso (137) senza conteggio');
});

// ---------- nono ciclo (D9) ----------
test('C9-1 (D9): pytest, un test nuovo della task va in ERROR (fixture) su un ramo già rosso: non è «già presente»', () => {
  const E = (tail) => ({ name: 'unit', ok: false, tail, code: 1, timedOut: false, truncated: false, ...S.summarizeTests(tail) });
  // (MAAT-01) con le sezioni dei fallimenti di pytest (righe «E»), come le stampa pytest
  const base = E(`${PYSEC('test_old', 'assert 0')}FAILED tests/test_a.py::test_old - assert 0\n=========== 1 failed, 10 passed in 0.50s ===========\n`);
  const task = E(`${PYSEC('ERROR at setup of test_new', 'RuntimeError: fixture')}${PYSEC('test_old', 'assert 0')}ERROR tests/test_b.py::test_new - RuntimeError: fixture\nFAILED tests/test_a.py::test_old - assert 0\n====== 1 failed, 10 passed, 1 error in 0.52s ======\n`);
  assert.deepStrictEqual([task.passed, task.failed, task.errors], [10, 1, 1], 'gli errori contati a parte');
  const r = AT.classify([task], [base]);
  assert.strictEqual(r.kind, 'new', JSON.stringify(r));
  assert.ok(r.fresh.includes('tests/test_b.py::test_new (error)'), JSON.stringify(r));
  // lo stesso errore da entrambe le parti: già presente
  assert.strictEqual(AT.classify([task], [task]).kind, 'preexisting');
  // errore di raccolta (senza ::) e un log «ERROR  app:x.py:12 …» che non è un nome
  const FX = require('../lib/fix');
  assert.deepStrictEqual(FX.failedTestNames('ERROR tests/test_c.py\nERROR    app.db:pool.py:12 connection refused\n', Infinity), ['tests/test_c.py (error)']);
});

// ---------- decimo ciclo (D10) ----------
test('C10-1 (D10-B1): jest con uscita tagliata, il rosso nuovo della task esce dalla coda: i nomi vengono da tutta l\'uscita, non è «già presente»', { timeout: 60000 }, async () => {
  const d = tmp();
  try {
    const prog = (fails) => `const log = s => process.stdout.write(s + '\\n');
${fails.map(([f, t]) => `log('FAIL src/${f}.test.js'); log('  \\u25cf ${f} \\u203a ${t}');`).join('\n')}
for (let i = 0; i < 300; i++) log('PASS src/C.test.js debug ' + 'x'.repeat(50) + ' ' + i);
log('FAIL src/A.test.js'); log('  \\u25cf A \\u203a t1');
log('Tests:       2 failed, 10 passed, 12 total');
process.exitCode = 1;`;
    fs.writeFileSync(path.join(d, 'base.js'), prog([['A', 't2']]));
    fs.writeFileSync(path.join(d, 'task.js'), prog([['B', 't3']]));
    const b = await S.runCommand(d, 'node base.js'), t = await S.runCommand(d, 'node task.js');
    assert.ok(t.truncated && t.namesFull && !/B \u203a t3/.test(t.tail), 'il rosso nuovo è fuori dalla coda');
    assert.ok(t.names.includes('B \u203a t3'), JSON.stringify(t.names));
    const row = r => ({ name: 'unit', ok: false, tail: r.tail, code: r.code, timedOut: false, truncated: true, ...S.countsOf(r), names: r.names, namesFull: r.namesFull });
    const r = AT.classify([row(t)], [row(b)]);
    assert.strictEqual(r.kind, 'new', JSON.stringify(r));
    // nomi dalla sola coda di un'uscita tagliata: incerto, mai «già presente»
    const tailOnly = x => { const o = row(x); delete o.names; delete o.namesFull; return o; };
    assert.strictEqual(AT.classify([tailOnly(t)], [tailOnly(b)]).kind, 'uncertain');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C10-2 (D10-B2): righe costruite con molti spazi non bloccano il conteggio dei riepiloghi', () => {
  const lines = [];
  for (let i = 0; i < 2000; i++) lines.push(i % 2 ? '1 passed' + ' '.repeat(290) + 'x' : '12 passed' + ' '.repeat(150) + '| ok');
  const t0 = Date.now();
  S.summarizeTests(lines.join('\n'));
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
  assert.deepStrictEqual(S.summarizeTests('Tests:       1 failed,   2 passed,  3 total'), { passed: 2, failed: 1 }, 'spazi multipli ancora riconosciuti');
  assert.deepStrictEqual(S.summarizeTests('  40 passing   (2s)'), { passed: 40, failed: null });
});

test('C10-3 (D10-B3): un echo che esegue un comando ($(…), `…`) con --prod non viene scartato', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c10-echo-'));
  try {
    pkg(d, { 'deploy:dev': 'bash scripts/deploy-dev.sh' });
    put(d, 'scripts/deploy-dev.sh', 'echo "Preview: $(npx vercel deploy --yes)"\n');
    const k0 = DD.devRiskInfo(d, 'npm run deploy:dev');
    put(d, 'scripts/deploy-dev.sh', 'echo "Preview: $(npx vercel deploy --prod --yes)"\n');
    const k1 = DD.devRiskInfo(d, 'npm run deploy:dev');
    assert.strictEqual(k1.risk, 'prod', JSON.stringify(k1));
    assert.notStrictEqual(k1.key, k0.key);
    put(d, 'scripts/deploy-dev.sh', 'echo "Preview: `npx vercel deploy --prod --yes`"\n');
    assert.strictEqual(DD.devRiskInfo(d, 'npm run deploy:dev').risk, 'prod', 'backtick');
    put(d, 'scripts/deploy-dev.sh', 'echo "Building $(git rev-parse --short HEAD) with production settings"\nrsync -a dist/ deploy@staging.example.com:/srv\n');
    assert.notStrictEqual(DD.devRiskInfo(d, 'npm run deploy:dev').risk, 'prod', 'E11: il testo del messaggio intorno a $(…) non conta');
    put(d, 'scripts/deploy-dev.sh', 'echo "deploying to production soon"\nrsync -a dist/ dev:/srv\n');
    assert.notStrictEqual(DD.devRiskInfo(d, 'npm run deploy:dev').risk, 'prod', 'un echo che è solo un messaggio resta fuori');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C10-4 (E10): pytest, test rosso con il teardown in errore, e suite tutta rossa su main senza «passed»: già presenti', () => {
  const E = (tail) => ({ name: 'unit', ok: false, tail, code: 1, timedOut: false, truncated: false, ...S.summarizeTests(tail) });
  const sc = PYSEC('test_c', 'assert 0');
  const td = `${sc}${PYSEC('ERROR at teardown of test_c', 'teardown')}FAILED tests/test_t.py::test_c - assert 0\nERROR tests/test_t.py::test_c - teardown\n===== 1 failed, 3 passed, 1 error in 0.2s =====\n`;
  assert.strictEqual(AT.classify([E(td)], [E(td.replace('3 passed', '2 passed'))]).kind, 'preexisting', 'FAILED ed ERROR sullo stesso test');
  const base = E(`${sc}FAILED tests/test_t.py::test_c - assert 0\n===== 1 failed in 0.1s =====\n`);
  const task = E(`${sc}FAILED tests/test_t.py::test_c - assert 0\n===== 1 failed, 1 passed in 0.1s =====\n`);
  assert.strictEqual(AT.classify([task], [base]).kind, 'preexisting', 'su main nessun «passed»');
  // e al contrario: su main 5 passati, con la task nessuno (la suite si ferma): non è già presente
  const base5 = E(`${sc}FAILED tests/test_t.py::test_c - assert 0\n===== 1 failed, 5 passed in 0.1s =====\n`);
  assert.notStrictEqual(AT.classify([base], [base5]).kind, 'preexisting');
  // un errore nuovo con la task (setup) resta della task
  const err = E(`${sc}${PYSEC('ERROR at setup of test_n', 'setup')}FAILED tests/test_t.py::test_c - assert 0\nERROR tests/test_u.py::test_n - setup\n===== 1 failed, 1 passed, 1 error in 0.1s =====\n`);
  assert.strictEqual(AT.classify([err], [task]).kind, 'new');
});

// ---------- undicesimo ciclo (D11) ----------
test('C11-1 (D11-1): righe lunghissime piene di spazi non bloccano la raccolta dei nomi', { timeout: 60000 }, async () => {
  const FX = require('../lib/fix');
  for (const head of ['not ok 1 a', 'FAIL a', '\u2716 a']) {
    const t0 = Date.now();
    FX.failedTestNames(head + ' \t'.repeat(32000) + 'b', Infinity);
    assert.ok(Date.now() - t0 < 300, `${head}: ${Date.now() - t0} ms`);
  }
  // i nomi di sempre restano uguali
  assert.deepStrictEqual(FX.failedTestNames('not ok 3 - somma # TODO\n\u2716 divide (12ms)\nFAIL src/a.test.js [ 12 ]\nFAIL src/b.test.js\n', Infinity), ['somma', 'divide', 'src/a.test.js', 'src/b.test.js']);
  const d = tmp();
  try {
    fs.writeFileSync(path.join(d, 'x.js'), "for (let i = 0; i < 4; i++) process.stdout.write('FAIL a' + ' '.repeat(60000) + 'b\\n'); process.exitCode = 1;");
    const t0 = Date.now();
    const r = await S.runCommand(d, 'node x.js', { timeoutMs: 20000 });
    assert.ok(Date.now() - t0 < 8000, `${Date.now() - t0} ms`);
    assert.strictEqual(r.namesFull, false, 'righe che cominciano come un nome e non esaminate: elenco non completo');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C11-2 (D11-2): un echo seguito da una pipe è l\'input del comando dopo, non un messaggio', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-c11-pipe-'));
  try {
    put(d, 'scripts/deploy-dev.sh', 'echo dev | ./push.sh\n');
    const k0 = DD.devRiskInfo(d, 'bash scripts/deploy-dev.sh');
    put(d, 'scripts/deploy-dev.sh', 'echo production | ./push.sh\n');
    const k1 = DD.devRiskInfo(d, 'bash scripts/deploy-dev.sh');
    assert.notStrictEqual(k1.key, k0.key, 'stessa impronta: DEV partirebbe da solo');
    assert.ok(k1.risk === 'prod' || k1.risk === 'ambiguous', JSON.stringify(k1));
    assert.ok(['prod', 'ambiguous'].includes(DD.devRiskInfo(d, 'echo production | bash push.sh').risk), 'salvato direttamente');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// D12: lo stesso rosso su più righe (vitest «× suite > A» e «FAIL file > suite > A», jest «✕ A» e «● suite › A») non conta
// come più nomi: un rosso nuovo che non ha un nome riconoscibile (mocha in una seconda suite) non diventa «già presenti».
test('C12-1 (D12-1): nomi doppi dello stesso rosso non coprono un rosso nuovo senza nome', { timeout: 60000 }, async () => {
  const d = tmp();
  try {
    const VIT = (rossi, passati) => rossi.map(n => `   × suite > ${n} 3ms`).concat(rossi.map(n => ` FAIL  src/x.test.ts > suite > ${n}\nAssertionError: expected ${n} to be ok`)).concat([` Test Files  1 failed (1)`, `      Tests  ${rossi.length} failed | ${passati} passed (6)`, '']).join('\n');
    put(d, 'base.txt', VIT(['A', 'C'], 4) + '\n  10 passing (20ms)\n');
    put(d, 'task.txt', VIT(['A'], 5) + '\n  9 passing (20ms)\n  1 failing\n\n  1) api\n       returns 200:\n     AssertionError: expected 500 to equal 200\n');
    put(d, 'base2.txt', VIT(['A'], 5) + '\n  9 passing (20ms)\n  1 failing\n\n  1) api\n       old broken thing:\n     Error: x\n');
    const entry = r => ({ name: 'default', ok: !!r.ok, tail: String(r.tail || ''), code: r.code, ...S.countsOf(r), ...(Array.isArray(r.names) && r.namesFull ? { names: r.names, namesFull: true } : {}) });
    const ref = r => AT.suitesOf({ suites: [{ name: 'default', ok: r.ok, code: r.code, passed: r.passed, failed: r.failed, names: r.names, namesFull: r.namesFull, tail: r.tail }] });
    const t = await S.runCommand(d, 'cat task.txt; exit 1');
    for (const f of ['base.txt', 'base2.txt']) {
      const b = await S.runCommand(d, `cat ${f}; exit 1`);
      const r = AT.classify([entry(t)], ref(b), { sameBase: true });
      assert.notStrictEqual(r.kind, 'preexisting', `${f}: ${JSON.stringify(r)}`);
    }
    // il caso buono resta: stessi rossi con nomi doppi, nessun altro rosso → già presenti
    put(d, 'v.txt', VIT(['A', 'C'], 4));
    const v = await S.runCommand(d, 'cat v.txt; exit 1');
    assert.strictEqual(AT.classify([entry(v)], ref(v), { sameBase: true }).kind, 'preexisting');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('C12-2 (D12-2): una riga ERROR enorme di pytest si legge in tempo lineare', () => {
  const FXL = require('../lib/fix');
  const t0 = Date.now();
  // 60.000 caratteri: in tempo quadratico qualche secondo, in tempo lineare pochi millisecondi (margine per i runner carichi)
  FXL.failedTestNames('ERROR ' + ':'.repeat(60000) + ' y', Infinity);
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
  assert.deepStrictEqual(FXL.failedTestNames('ERROR tests/x.py::test_y - boom\nERROR tests/c.py\nFAILED tests/a.py::t - x\nFAILED nota bene', Infinity), ['tests/x.py::test_y (error)', 'tests/c.py (error)', 'tests/a.py::t']);
});

// E13: un test di primo livello con «/» o un nome di file nel titolo (supertest, node:test) non è la riga di un file:
// lo stesso rosso già sul ramo resta «già presente».
test('C13-1 (E13): rossi già presenti con «/» o «.json» nel nome: già presenti, l\'unione automatica resta possibile', () => {
  const FXL = require('../lib/fix');
  const outs = [
    'FAIL src/api.test.js\n  ● GET /users returns the list\n\n    expect(received).toHaveLength(expected)\n\nTests:       1 failed, 4 passed, 5 total\n',
    "not ok 1 - POST /login rejects bad password\n  ---\n  error: 'expected 401'\n  ...\n# pass 4\n# fail 1\n",
    '✖ loads config.json (3.1ms)\n  SyntaxError: Unexpected token\nℹ pass 4\nℹ fail 1\n',
  ];
  for (const o of outs) {
    const e = { name: 'Test', ok: false, tail: o, code: 1, ...S.summarizeTests(o), names: FXL.failedTestNames(o, Infinity), namesFull: true };
    assert.strictEqual(AT.classify([e], [e], { sameBase: true }).kind, 'preexisting', `${o} → ${JSON.stringify(e)}`);
  }
});

// D13: nomi che non sono test falliti (il describe genitore di node:test, «✖ 1 problem» di eslint) non coprono i falliti
// di un runner di cui non si leggono i nomi (mocha): un rosso mocha scambiato con un altro non è «già presente».
test('C13-2 (D13): falliti di mocha accanto a node:test o eslint: mai «già presenti»; i runner senza nomi contano a parte', { timeout: 60000 }, async () => {
  const d = tmp();
  try {
    const mocha = n => `console.log("\\n  3 passing (5ms)\\n  1 failing\\n\\n  1) M\\n       ${n}:\\n     AssertionError: boom\\n"); process.exitCode = 1;`;
    put(d, 'test/s.test.js', "const {describe,it}=require('node:test');const assert=require('assert');describe('S',()=>{it('a',()=>assert.ok(false));it('b',()=>{});});");
    put(d, 'lint.js', 'console.log("\\n/x/a.js\\n  1:1  warning  Unexpected console statement  no-console\\n\\n✖ 1 problem (0 errors, 1 warning)\\n");');
    put(d, 'old.js', mocha('m_old')); put(d, 'new.js', mocha('m_new'));
    const entry = r => ({ name: 'unit', ok: !!r.ok, tail: String(r.tail || ''), code: r.code, ...S.countsOf(r), ...(Array.isArray(r.names) && r.namesFull ? { names: r.names, namesFull: true } : {}) });
    const ref = r => AT.suitesOf({ suites: [{ name: 'unit', ok: r.ok, code: r.code, ...S.countsOf(r), names: r.names, namesFull: r.namesFull, tail: r.tail }] });
    for (const pre of ['node --test test/ ;', 'node lint.js &&']) {
      const b = await S.runCommand(d, `${pre} node old.js`), t = await S.runCommand(d, `${pre} node new.js`);
      const r = AT.classify([entry(t)], ref(b), { sameBase: true });
      assert.notStrictEqual(r.kind, 'preexisting', `${pre}: ${JSON.stringify(r)}`);
      assert.ok(!(t.names || []).some(n => /problem/.test(n)), 'l\'avviso di eslint non è un test');
    }
    // conteggi a parte per i runner senza nomi; jest, vitest, pytest e node --test no
    const u = o => S.summarizeTests(o).unnamed || 0;
    assert.strictEqual(u('  3 passing (5ms)\n  2 failing\n'), 2, 'mocha');
    assert.strictEqual(u(' 4 pass\n 1 fail\n'), 1, 'bun');
    assert.strictEqual(u('test result: FAILED. 3 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s'), 1, 'cargo');
    assert.strictEqual(u('  1 failed\n  3 passed (2.1s)\n'), 1, 'playwright');
    for (const o of ['Tests:       1 failed, 4 passed, 5 total', ' Tests  1 failed | 5 passed (6)', '==== 1 failed, 2 passed in 0.12s ====', '1 failed in 0.12s', '# pass 4\n# fail 1', 'ℹ pass 4\nℹ fail 1']) assert.strictEqual(u(o), 0, o);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// D14: i falliti senza nomi dietro il prefisso di pnpm -r, le righe FAIL di jest con la durata o il progetto, gli errori
// non gestiti di vitest: in nessun caso un rosso diverso diventa «già presente».
test('C14-1 (D14): prefisso di pnpm -r, righe FAIL di jest, errori non gestiti di vitest: mai «già presenti» con un rosso diverso', () => {
  const FXL = require('../lib/fix');
  const E = o => ({ name: 'Test', ok: false, tail: o, code: 1, ...S.summarizeTests(o), names: FXL.failedTestNames(o, Infinity), namesFull: true });
  const u = o => S.summarizeTests(o).unnamed || 0;
  assert.strictEqual(u('packages/e2e test:   1 failed'), 1, 'playwright dietro pnpm -r');
  assert.strictEqual(u('packages/rs test: test result: FAILED. 0 passed; 2 failed; 0 ignored'), 2, 'cargo dietro pnpm -r');
  assert.strictEqual(u('packages/d test: FAILED | 0 passed | 1 failed (5ms)'), 1, 'deno dietro pnpm -r');
  assert.strictEqual(u('      Errors  1 error'), 1, 'vitest, errore non gestito');
  assert.strictEqual(u('packages/b test: Tests  1 failed | 4 passed (5)'), 0, 'vitest dietro pnpm -r ha i nomi');
  assert.deepStrictEqual(FXL.failedTestNames('FAIL src/a.test.js (5.21 s)\nFAIL  web  src/b.test.js\nFAIL  src/x.test.ts > suite > A', Infinity), ['src/a.test.js', 'src/b.test.js', 'src/x.test.ts > suite > A']);
  const jest = f => `${f}\n  ● A › x\n\n    Error: boom\n\nTests:       1 failed, 3 passed, 4 total\n`;
  const pw = n => `packages/e2e test:   1) [chromium] › e2e.spec.ts:3:5 › ${n} ───\npackages/e2e test:   1 failed\npackages/e2e test:   4 passed (2.1s)\n`;
  for (const f of ['FAIL src/a.test.js (5.21 s)', 'FAIL  web  src/a.test.js']) {
    const r = AT.classify([E(jest(f) + pw('logout'))], [E(jest(f) + pw('login'))], { sameBase: true });
    assert.notStrictEqual(r.kind, 'preexisting', `${f}: ${JSON.stringify(r)}`);
  }
  const vit = extra => ` FAIL  src/x.test.ts > A > x\n${extra}      Tests  1 failed | 3 passed (4)\n`;
  const r = AT.classify([E(vit('⎯⎯ Unhandled Errors ⎯⎯\nUnhandled Rejection\nError: boom\n      Errors  1 error\n'))], [E(vit(''))], { sameBase: true });
  assert.notStrictEqual(r.kind, 'preexisting', JSON.stringify(r));
  // il caso buono resta: jest con la riga del file lento, stesso rosso da entrambe le parti
  assert.strictEqual(AT.classify([E(jest('FAIL src/a.test.js (5.21 s)'))], [E(jest('FAIL src/a.test.js (5.21 s)'))], { sameBase: true }).kind, 'preexisting');
});

// E14: il riepilogo di pytest-sugar («Results (…):», «1 failed» da solo) è di un runner con i nomi (FAILED …); le righe
// per file e delle istantanee di jest non contano neanche dietro un prefisso di pacchetto.
test('C15-1 (E14): pytest-sugar con un rosso già presente: già presenti; jest dietro un prefisso: niente righe per file', () => {
  const FXL = require('../lib/fix');
  const sugar = n => `collected ${n + 1} items\n\n test_a.py ⨯   40% ████\n${PYSEC('test_pre_broken', 'assert 1 == 2')}=========================== short test summary info ============================\nFAILED test_a.py::test_pre_broken - assert 1 == 2\n\nResults (0.23s):\n       ${n} passed\n       1 failed\n         - test_a.py:4 test_pre_broken\n`;
  const E = o => ({ name: 'Test', ok: false, tail: o, code: 1, ...S.summarizeTests(o), names: FXL.failedTestNames(o, Infinity), namesFull: true });
  assert.strictEqual(S.summarizeTests(sugar(5)).unnamed, undefined);
  assert.strictEqual(AT.classify([E(sugar(5))], [E(sugar(4))], { sameBase: false }).kind, 'preexisting');
  // dopo una riga vuota una riga «1 failed» da sola torna a essere di un runner senza nomi (playwright)
  assert.strictEqual(S.summarizeTests(sugar(5) + '\n  1 failed\n').unnamed, 1);
  for (const p of ['@r/a:test: ', '[@s/a]: ', 'packages/a test: ', 'packages/a: ']) {
    const o = ['Test Suites: 1 failed, 1 passed, 2 total', 'Tests:       1 failed, 3 passed, 4 total', 'Snapshots:   2 failed, 1 passed, 3 total'].map(x => p + x).join('\n');
    assert.deepStrictEqual(S.summarizeTests(o), { passed: 3, failed: 1 }, p);
  }
});

// D15: pytest, un test con uno spazio nel parametro si rompe mentre un ERROR resta: i nomi degli errori non coprono i
// falliti, e il nome col parametro si legge. Mai «già presenti».
test('C16-1 (D15): pytest con ERROR che resta e un test rotto con «[hello world]»: non è «già presente»', () => {
  const FXL = require('../lib/fix');
  const E = o => ({ name: 'Test', ok: false, tail: o, code: 1, ...S.summarizeTests(o), names: FXL.failedTestNames(o, Infinity), namesFull: true });
  const py = (f, e) => `=========================== short test summary info ============================\n${f}\n${e}\n==================== 1 failed, 4 passed, 1 error in 0.12s =====================\n`;
  const db = 'ERROR tests/test_x.py::test_db - ConnectionRefusedError: [Errno 111] Connecti...';
  // revisore F: con le sezioni dei fallimenti da entrambe le parti (come le stampa pytest), così decidono i nomi e non
  // la sola mancanza dei dettagli
  const dbs = PYSEC('ERROR at setup of test_db', 'ConnectionRefusedError: [Errno 111]');
  const base = PYSEC('test_flaky', 'AssertionError: timeout') + dbs + py('FAILED tests/test_x.py::test_flaky - AssertionError: timeout', db);
  const task = PYSEC('test_parse[hello world]', "AssertionError: assert 'hello'") + dbs + py("FAILED tests/test_x.py::test_parse[hello world] - AssertionError: assert 'hel...", db);
  assert.deepStrictEqual(FXL.failedTestNames(task, Infinity), ['tests/test_x.py::test_parse[hello world]', 'tests/test_x.py::test_db (error)']);
  assert.notStrictEqual(AT.classify([E(task)], [E(base)], { sameBase: true }).kind, 'preexisting');
  // un ERROR diverso al posto di un altro: non è «già presente»
  const b2 = PYSEC('test_a', 'AssertionError: boom') + PYSEC('ERROR at setup of test_db', 'ConnectionRefusedError: [Errno 111]') + py('FAILED tests/test_x.py::test_a - AssertionError: boom', 'ERROR tests/test_x.py::test_db - ConnectionRefusedError: [Errno 111]');
  const t2 = PYSEC('test_a', 'AssertionError: boom') + PYSEC('ERROR at setup of test_io[big file]', 'PermissionError: [Errno 13]') + py('FAILED tests/test_x.py::test_a - AssertionError: boom', 'ERROR tests/test_x.py::test_io[big file] - PermissionError: [Errno 13]');
  assert.notStrictEqual(AT.classify([E(t2)], [E(b2)], { sameBase: true }).kind, 'preexisting');
  // un ERROR senza nome leggibile rende l'elenco incompleto
  const t3 = PYSEC('test_a', 'AssertionError: boom') + PYSEC('ERROR at setup of something weird', 'RuntimeError: x') + py('FAILED tests/test_x.py::test_a - AssertionError: boom', 'ERROR at setup of something weird');
  assert.notStrictEqual(AT.classify([E(t3)], [E(t3)], { sameBase: true }).kind, 'preexisting');
  // i casi buoni restano: stesso FAILED ed ERROR da entrambe le parti, «- » dentro i parametri, unittest non è un nome
  assert.strictEqual(AT.classify([E(b2)], [E(b2)], { sameBase: true }).kind, 'preexisting');
  assert.deepStrictEqual(FXL.failedTestNames('FAILED tests/t.py::test_s[9 - 4] - assert 5 == 6\nFAILED (failures=1)', Infinity), ['tests/t.py::test_s[9 - 4]']);
});

// E15: un log dei test «parola: N failed» non è il riepilogo di un pacchetto; i prefissi veri di pnpm, turbo e yarn sì.
test('C16-2 (E15): log «Sync: 2 failed» fuori dai numeri; prefissi di pnpm, turbo e yarn riconosciuti; tempo lineare', () => {
  for (const log of ['Sync: 2 failed', 'upload: 3 failed', 'INFO root:test_a.py:4 sync: 2 failed', 'retry: 1 failed (3ms)', 'foo: Errors 1 error', 'step: Test Suites: 1 failed'])
    assert.deepStrictEqual(S.summarizeTests(log), { passed: null, failed: null }, log);
  const base = 'Tests:       1 failed, 3 passed, 4 total\n';
  assert.deepStrictEqual(S.summarizeTests('retry: 2 failed\n' + base), { passed: 3, failed: 1 });
  assert.deepStrictEqual(S.summarizeTests('packages/e2e test: 1 failed'), { passed: null, failed: 1, unnamed: 1 }, 'pnpm -r');
  assert.deepStrictEqual(S.summarizeTests('@r/e2e:test: 1 failed'), { passed: null, failed: 1, unnamed: 1 }, 'turbo con scope');
  assert.deepStrictEqual(S.summarizeTests('web:test: Tests: 1 failed, 2 passed, 3 total'), { passed: 2, failed: 1 }, 'turbo');
  assert.deepStrictEqual(S.summarizeTests('[@s/a]: Tests: 1 failed, 2 passed, 3 total'), { passed: 2, failed: 1 }, 'yarn');
  assert.deepStrictEqual(S.summarizeTests('packages/a: Tests  50 passed'), { passed: 50, failed: null }, 'npm workspaces');
  assert.deepStrictEqual(S.summarizeTests('@r/a:test: Errors 1 error'), { passed: null, failed: null, unnamed: 1 }, 'vitest dietro turbo');
  const t0 = Date.now();
  for (const x of ['a:/'.repeat(99), 'a/@'.repeat(99) + ': 1 failed', 'a:b:'.repeat(74) + ' 1 failed', '@'.repeat(290) + ':x: 1 failed']) S.summarizeTests(x);
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
});

// D16: nomi più lunghi di 150 caratteri (pytest con classe e parametri, catene di describe): interi per l'attribuzione,
// così un caso parametrizzato sistemato e uno fratello rotto non sono «lo stesso test».
test('C17-1 (D16): due test con lo stesso inizio di 150 caratteri non sono lo stesso rosso', () => {
  const FXL = require('../lib/fix');
  const P = 'tests/integration/api/test_deployments_endpoint.py::TestDeploymentsListEndpoint::test_list_deployments_returns_paginated_results_for_each_region_and_page_size';
  const py = r => `${PYSEC(`TestDeploymentsListEndpoint.test_list_deployments_returns_paginated_results_for_each_region_and_page_size[staging-${r}]`, 'assert False')}FAILED ${P}[staging-${r}] - assert False\n====== 1 failed, 2 passed in 0.10s ======\n`;
  const E = o => ({ name: 'Test', ok: false, tail: o, code: 1, ...S.summarizeTests(o), names: FXL.failedTestNames(o, Infinity), namesFull: true });
  assert.ok(P.length > 150);
  const r = AT.classify([E(py('us-east-1'))], [E(py('eu-west-1'))], { sameBase: true });
  assert.strictEqual(r.kind, 'new', JSON.stringify(r));
  assert.ok(r.fresh.some(n => n.endsWith('[staging-us-east-1]')), JSON.stringify(r));
  assert.strictEqual(AT.classify([E(py('eu-west-1'))], [E(py('eu-west-1'))], { sameBase: true }).kind, 'preexisting');
  // nei messaggi brevi (max finito) i nomi restano tagliati
  assert.ok(FXL.failedTestNames(py('eu-west-1'))[0].length <= 150);
});

// E16: pytest con soli errori sul riferimento («1 error in …»), la task aggiunge un test verde: stessi nomi, già presenti.
test('C17-2 (E16): riepilogo di soli errori da una parte: i conteggi mancanti valgono 0', () => {
  const FXL = require('../lib/fix');
  const E = o => ({ name: 'Test', ok: false, tail: o, code: 1, ...S.summarizeTests(o), names: FXL.failedTestNames(o, Infinity), namesFull: true });
  const err = `${PYSEC('ERROR at setup of test_db', 'ConnectionRefusedError')}ERROR tests/test_x.py::test_db - ConnectionRefusedError\n`;
  const base = E(`${err}=========== 1 error in 0.10s ===========\n`);
  const task = E(`${err}====== 1 passed, 1 error in 0.11s ======\n`);
  assert.strictEqual(AT.classify([task], [base], { sameBase: false }).kind, 'preexisting');
  // un errore diverso resta nuovo
  const t2 = E('ERROR tests/test_x.py::test_io - PermissionError\n====== 1 passed, 1 error in 0.11s ======\n');
  assert.strictEqual(AT.classify([t2], [base], { sameBase: false }).kind, 'new');
});
