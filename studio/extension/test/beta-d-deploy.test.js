'use strict';
// 0.19.4, revisioni D ed E del codice di pubblicazione. Un test per difetto, che fallisce sul codice di prima:
// (D1) uno script fuori dal progetto indicato con «~» o con una variabile («bash ~/deploy.sh», «"$HOME/deploy.sh"»,
//      «${HOME}/x.sh», «$VAR/x.sh») non si legge mai ed è ambiguo: per DEV si salva solo con la conferma;
// (E2) un comando salvato dalla 0.19.3 il cui script fa «cd "$(git rev-parse --show-toplevel)"» non diventa ambiguo
//      (a: è la radice del progetto; b: un nome che dice DEV non diventa ambiguo per una cartella non seguita dentro il
//      progetto; c: un'impronta calcolata con le regole di prima, cambiata solo per le regole nuove, non ferma DEV, e se
//      con le regole nuove potrebbe pubblicare in produzione lo dice con il motivo vero);
// (D3) un DEV automatico in attesa del ramo occupato rilegge, a ogni nuovo tentativo, il punto di arrivo delle task.
// Git vero, VS Code finto; nessuna pubblicazione vera (i comandi scrivono l'ambiente in un file).
require('./lang-it');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const M = require('../lib/model');
const dd = require('../lib/deploy-detect');

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-deploy-')));
const mk = files => { const d = tmp(); for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } return d; };
const pj = scripts => JSON.stringify({ scripts });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- D1: script fuori dal progetto, con «~» o con una variabile ----------
test('D1 «bash ~/deploy.sh», «"$HOME/deploy.sh"», «${HOME}/…», «$VAR/x.sh»: ambigui come «/opt/deploy.sh», con il motivo', () => {
  const d = mk({ 'package.json': pj({}) });
  for (const cmd of ['bash ~/deploy.sh', 'bash "$HOME/deploy.sh"', 'bash ${HOME}/deploy.sh', 'bash "${HOME}/deploy.sh"', '$DEPLOY_DIR/x.sh', 'sh $VAR/x.sh', 'node ~/tools/pub.js', 'bash /opt/deploy.sh', 'bash ../x.sh']) {
    const r = dd.devRiskInfo(d, cmd);
    assert.strictEqual(r.risk, 'ambiguous', `«${cmd}»: ${JSON.stringify(r)}`);
    assert.ok(Array.isArray(r.unresolved) && r.unresolved.length, `«${cmd}»: il motivo`);
  }
});
test('D1 anche dentro uno script del progetto; decisione: un nome che dice DEV non basta («bash ~/deploy-dev.sh» resta ambiguo)', () => {
  const d = mk({ 'package.json': pj({ 'deploy:dev': 'bash scripts/deploy-dev.sh' }), 'scripts/deploy-dev.sh': '#!/bin/bash\nset -e\nnpm run build\nbash "$HOME/bin/push.sh" dev\n' });
  // il nome dice DEV, ma quello che pubblica davvero è fuori dal progetto e non si legge: la conferma al salvataggio
  // costa una domanda; partire da solo con codice mai visto potrebbe pubblicare in produzione
  for (const cmd of ['npm run deploy:dev', 'bash scripts/deploy-dev.sh', 'bash ~/deploy-dev.sh', 'bash "$HOME/deploy-staging.sh"']) {
    const r = dd.devRiskInfo(d, cmd);
    assert.strictEqual(r.risk, 'ambiguous', `«${cmd}»: ${JSON.stringify(r)}`);
  }
});
test('D1 mai letto: lo script fuori dal progetto non entra nel testo seguito, nemmeno se esiste', () => {
  const home = tmp();
  fs.writeFileSync(path.join(home, 'deploy.sh'), '#!/bin/bash\nvercel deploy --prod --yes # SEGNO-FUORI\n');
  const d = mk({ 'package.json': pj({}) });
  const old = process.env.HOME;
  process.env.HOME = home;
  try {
    for (const cmd of ['bash ~/deploy.sh', 'bash "$HOME/deploy.sh"', `bash ${home.replace(/\\/g, '/')}/deploy.sh`]) {
      assert.ok(!/SEGNO-FUORI|vercel/.test(dd.expandText(d, cmd)), `«${cmd}»: letto un file fuori dal progetto`);
      assert.strictEqual(dd.devRisk(d, cmd), 'ambiguous', cmd);
    }
  } finally { process.env.HOME = old; }
});
test('D1 nessun falso allarme: percorso remoto di una copia, caricatore di nvm, script vicino allo script («$(dirname "$0")/…») seguito nel progetto', () => {
  const d = mk({ 'scripts/deploy-dev.sh': '#!/bin/bash\nset -e\n. ~/.nvm/nvm.sh\nscp dist/app.js $DEV_HOST:/srv/app.js\nbash "$(dirname "$0")/notify.sh"\n', 'scripts/notify.sh': '#!/bin/bash\ncurl -s https://hooks.example.com/staging\n' });
  const r = dd.devRiskInfo(d, 'bash scripts/deploy-dev.sh');
  assert.deepStrictEqual([r.risk, r.unresolved], [null, undefined], JSON.stringify(r));
  assert.match(dd.expandText(d, 'bash scripts/deploy-dev.sh'), /hooks\.example\.com/, 'lo script vicino si legge');
  // e quello che lo script vicino fa conta: se pubblica in produzione, prod
  fs.writeFileSync(path.join(d, 'scripts/notify.sh'), '#!/bin/bash\nnpx vercel deploy --prod --yes\n');
  assert.strictEqual(dd.devRisk(d, 'bash scripts/deploy-dev.sh'), 'prod');
});

// ---------- E2 a/b: la radice del progetto e i nomi che dicono DEV ----------
const E2_SCRIPT = '#!/bin/bash\nset -e\ncd "$(git rev-parse --show-toplevel)"\necho "COMMIT=$MAAT_COMMIT" > .deploy.env\nrsync -az --delete dist/ deploy@dev-server:/srv/app\n';
test('E2a «cd "$(git rev-parse --show-toplevel)"» (anche senza virgolette, con i backtick, con una sottocartella) è la radice del progetto', () => {
  const d = mk({ 'scripts/deploy-dev.sh': E2_SCRIPT });
  const r = dd.devRiskInfo(d, 'bash scripts/deploy-dev.sh');
  assert.deepStrictEqual([r.risk, r.unresolved], [null, undefined], 'il caso della revisione E: ' + JSON.stringify(r));
  const WS = { 'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }), 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { 'push:staging': 'vercel deploy --yes' } }) };
  for (const cd of ['cd "$(git rev-parse --show-toplevel)"', 'cd $(git rev-parse --show-toplevel)', 'cd `git rev-parse --show-toplevel`', "cd '$(git rev-parse --show-toplevel)'"]) {
    const e = mk({ ...WS, 'ops/up.sh': `#!/bin/bash\n${cd}\ncd apps/web && npm run push:staging\n` });
    const x = dd.devRiskInfo(e, 'bash ops/up.sh');
    assert.deepStrictEqual([x.risk, x.unresolved], [null, undefined], `${cd}: ${JSON.stringify(x)}`);
    fs.writeFileSync(path.join(e, 'apps/web/package.json'), JSON.stringify({ name: 'web', scripts: { 'push:staging': 'vercel deploy --prod --yes' } }));
    // («push:staging» dice DEV, lo script del pacchetto produzione: indicazioni di tutti e due, quindi ambiguo)
    assert.match(dd.expandText(e, 'bash ops/up.sh'), /vercel deploy --prod/, `${cd}: seguito nella cartella giusta`);
    assert.strictEqual(dd.devRisk(e, 'bash ops/up.sh'), 'ambiguous', cd);
  }
  const s = mk({ ...WS, 'ops/up.sh': '#!/bin/bash\ncd "$(git rev-parse --show-toplevel)/apps/web"\nnpm run push:staging\n' });
  assert.deepStrictEqual(dd.devRiskInfo(s, 'bash ops/up.sh').unresolved, undefined, 'radice e sottocartella');
});
test('E2b nome che dice DEV, senza segni di produzione: una cartella non seguita DENTRO il progetto non lo rende ambiguo; fuori sì', () => {
  // «cd build» (una cartella creata quando gira, che adesso non c'è): dentro il progetto
  const d = mk({ 'scripts/deploy-dev.sh': '#!/bin/bash\nset -e\ncd build\nrsync -az . deploy@dev-server:/srv/app\n', 'scripts/release.sh': '#!/bin/bash\nset -e\ncd build\nrsync -az . deploy@server:/srv/app\n', 'scripts/deploy-staging.sh': '#!/bin/bash\ncd $APP_DIR\n./run.sh\n' });
  const a = dd.devRiskInfo(d, 'bash scripts/deploy-dev.sh');
  assert.strictEqual(a.risk, null, JSON.stringify(a));
  assert.ok(a.unresolved && a.unresolved.length, 'il motivo resta, per chi lo legge');
  assert.strictEqual(dd.devRisk(d, 'bash scripts/release.sh'), 'ambiguous', 'un nome che non dice DEV resta ambiguo');
  assert.strictEqual(dd.devRisk(d, 'bash scripts/deploy-staging.sh'), 'ambiguous', 'una cartella fuori dal progetto (variabile) resta ambigua anche con un nome DEV');
  // -r / --workspaces: si leggono gli script di quel nome di ogni pacchetto; uno di produzione ⇒ prod
  const w = mk({ 'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }), 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { 'deploy:staging': 'vercel deploy --yes' } }), 'apps/api/package.json': JSON.stringify({ name: 'api', scripts: { 'deploy:staging': 'fly deploy --app api-prod' } }) });
  assert.strictEqual(dd.devRisk(w, 'pnpm -r run deploy:staging'), 'prod', 'un pacchetto pubblica in produzione');
  assert.strictEqual(dd.devRisk(w, 'npm run deploy:staging --workspaces'), 'prod');
});

// ---------- l'estensione intera ----------
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
function setup(t) {
  const root = tmp();
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
  // gli script di pubblicazione stanno in ops/, ignorata da git (l'unione non li tocca); .deploy.env lo scrivono loro
  fs.writeFileSync(path.join(repo, '.gitignore'), 'ops/\n.deploy.env\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true });
  const modals = [];
  const warn = f.vscode.window.showWarningMessage;
  f.vscode.window.showWarningMessage = (msg, o, ...rest) => { if (o && typeof o === 'object' && o.modal) modals.push(msg); return warn(msg, o, ...rest); };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const log = path.join(root, 'pubblicati.txt');
  const logLine = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !(await ok()); i++) { await sleep(50); await refresh(); } assert.ok(await ok(), what); };
  const save = c => f.send({ type: 'action', action: 'deploySave', project: repo, arg: { env: 'dev', cmd: c, url: '' } });
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  const events = async () => S.readEvents(repo);
  const shown = re => f.shown.some(s => re.test(String(s)));
  return { root, repo, f, answers, modals, refresh, status, logLine, pubs, task, wait, save, put, events, shown };
}
async function open(E, settings = {}) {
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testCommand: 'node t.js', ...settings });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.refresh();
}
async function doneTask(E, title, stop = null) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase() + '.txt'), title + '\n');
  E.status(t.worktree, { step: 'done', state: 'done' }); await E.refresh();
  return t;
}
const AMB = /ambiente non determinabile/;

test('D1 «bash ~/deploy.sh» per DEV: domanda prima del salvataggio; senza risposta non si salva (prima si salvava senza domande)', { timeout: 120000 }, async t => {
  const E = setup(t);
  await open(E);
  for (const c of ['bash ~/deploy.sh', 'bash "$HOME/deploy.sh"']) {
    const n = E.modals.length;
    await E.save(c);
    assert.strictEqual(E.modals.filter(m => AMB.test(m)).length, n + 1, `«${c}»: chiesto prima`);
    assert.ok(E.f.shown.some(m => /^DETTAGLIO .*Non riesco a seguire/.test(m)), 'detto che cosa non si segue');
    assert.strictEqual((await S.loadSettings(E.repo)).deploy, undefined, `«${c}»: non salvato senza la conferma`);
  }
  E.answers.push({ match: AMB, reply: 'Salva per DEV' });
  await E.save('bash ~/deploy.sh');
  const s = await S.loadSettings(E.repo);
  assert.deepStrictEqual([s.deploy.dev, s.deployCheck.dev.risk, s.deployCheck.dev.rules], ['bash ~/deploy.sh', 'ambiguous', dd.RULES], 'confermato: salvato, con la versione delle regole');
});

test('E2c impostazioni della 0.19.3 (impronta di prima, nessun rischio): lo script con «cd "$(git rev-parse --show-toplevel)"» pubblica da solo, senza avvisi; l\'impronta si aggiorna in silenzio', { timeout: 180000 }, async t => {
  const E = setup(t);
  const c = 'bash ops/deploy-dev.sh';
  E.put('ops/deploy-dev.sh', `#!/bin/bash\nset -e\n${E.logLine}\ncd "$(git rev-parse --show-toplevel)"\necho "COMMIT=$MAAT_COMMIT" > .deploy.env\nfalse && rsync -az --delete dist/ deploy@dev-server:/srv/app\nexit 0\n`);
  const now = dd.devRiskInfo(E.repo, c);
  assert.deepStrictEqual([now.risk, now.unresolved], [null, undefined], JSON.stringify(now));
  // la 0.19.3 lo salvava con un'impronta diversa (non teneva l'echo verso il file) e senza la versione delle regole
  const old = { cmd: c, key: '0193'.padEnd(40, '0'), risk: null };
  await open(E, { deploy: { dev: c }, deployUrl: { dev: '' }, deployCheck: { dev: old } });
  const A = await doneTask(E, 'Vecchia');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1 || E.shown(/PRODUZIONE/), 'un esito');
  assert.deepStrictEqual(E.pubs(), ['dev'], 'DEV partito da solo: ' + E.f.shown.join('\n'));
  assert.ok(!E.shown(/PRODUZIONE/), 'nessun avviso falso');
  const chk = (await S.loadSettings(E.repo)).deployCheck.dev;
  assert.deepStrictEqual(chk, { cmd: c, key: now.key, risk: null, rules: dd.RULES }, 'impronta aggiornata in silenzio');
});

test('E2c impostazioni di prima, e con le regole nuove il comando potrebbe pubblicare in produzione: DEV non parte, con il motivo vero; risalvarlo chiede la conferma', { timeout: 180000 }, async t => {
  const E = setup(t);
  const c = 'bash ops/upload.sh';
  // uno script che con le regole di prima non diceva niente (lo script fuori dal progetto non si vedeva)
  E.put('ops/upload.sh', `#!/bin/bash\n${E.logLine}\nfalse && bash "$HOME/deploy.sh"\nexit 0\n`);
  const now = dd.devRiskInfo(E.repo, c);
  assert.strictEqual(now.risk, 'ambiguous', JSON.stringify(now));
  await open(E, { deploy: { dev: c }, deployUrl: { dev: '' }, deployCheck: { dev: { cmd: c, key: now.key, risk: null } } });
  const A = await doneTask(E, 'Unita');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || E.shown(/PRODUZIONE/), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV partito da solo con un comando che ora è ambiguo e non è mai stato confermato');
  assert.ok(E.shown(/regole cambiate.*potrebbe pubblicare in PRODUZIONE.*salvalo di nuovo/), 'il motivo vero: ' + E.f.shown.join('\n'));
  assert.ok(!E.shown(/è cambiato dopo che l'hai salvato/), 'non «è cambiato dopo che l\'hai salvato»');
  assert.ok(E.f.buttons.some(b => /regole cambiate/.test(b.msg) && b.items.includes('Pubblica su DEV…')), 'con la pubblicazione a mano');
  // risalvato uguale: la conferma che non c'era mai stata
  await E.save(c);
  assert.strictEqual(E.modals.filter(m => AMB.test(m)).length, 1, 'risalvarlo chiede la conferma');
});

test('R3-1a impostazioni senza nessuna impronta (0.19.3, o scritte a mano), comando che indica la produzione: DEV non parte, con il motivo vero', { timeout: 180000 }, async t => {
  const E = setup(t);
  const c = 'bash ops/upload.sh';
  E.put('ops/upload.sh', `#!/bin/bash\n${E.logLine}\nfalse && npx vercel --prod --yes\nexit 0\n`);
  assert.strictEqual(dd.devRiskInfo(E.repo, c).risk, 'prod');
  // deployCheck non c'è (prima del ciclo 3 partiva da solo senza nessun controllo)
  await open(E, { deploy: { dev: c }, deployUrl: { dev: '' } });
  const A = await doneTask(E, 'Unita');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || E.shown(/PRODUZIONE/), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV partito da solo con un comando mai controllato che può indicare la produzione');
  assert.ok(E.shown(/non è mai stato controllato.*PRODUZIONE/), 'il motivo vero: ' + E.f.shown.join('\n'));
  assert.ok(E.f.buttons.some(b => /mai stato controllato/.test(b.msg) && b.items.includes('Pubblica su DEV…')), 'con la pubblicazione a mano');
  assert.ok(!((await S.loadSettings(E.repo)).deployCheck || {}).dev, 'nessuna impronta scritta da sola per un comando rischioso');
  // il primo controllo, dopo l'unione (non solo quello sotto il lucchetto della pubblicazione)
  assert.ok((await E.events()).some(e => /non è mai stato controllato/.test(e.text || '')), 'evento dell\'unione: ' + JSON.stringify(await E.events()));
});

test('R3-1b impostazioni senza nessuna impronta (di prima della 0.19.3, o scritte a mano), comando senza rischio: DEV parte da solo e l\'impronta si scrive in silenzio', { timeout: 180000 }, async t => {
  const E = setup(t);
  const c = 'bash ops/deploy-dev.sh';
  E.put('ops/deploy-dev.sh', `#!/bin/bash\nset -e\n${E.logLine}\necho ok\nexit 0\n`);
  const now = dd.devRiskInfo(E.repo, c);
  assert.strictEqual(now.risk, null, JSON.stringify(now));
  await open(E, { deploy: { dev: c }, deployUrl: { dev: '' } });
  const A = await doneTask(E, 'Unita');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1 || E.shown(/PRODUZIONE/), 'un esito');
  assert.deepStrictEqual(E.pubs(), ['dev'], 'DEV partito da solo: ' + E.f.shown.join('\n'));
  assert.ok(!E.shown(/PRODUZIONE/), 'nessun avviso falso');
  assert.deepStrictEqual(((await S.loadSettings(E.repo)).deployCheck || {}).dev, { cmd: c, key: now.key, risk: null, rules: dd.RULES }, 'impronta scritta in silenzio');
});

test('D3 DEV automatico in attesa del ramo occupato, intanto la task passa a «fermati all\'unione»: il nuovo tentativo non pubblica', { timeout: 180000 }, async t => {
  const E = setup(t);
  await open(E);
  await E.save(`${E.logLine} staging`);
  assert.deepStrictEqual(E.modals, [], 'comando DEV: nessuna domanda');
  let A = null, claims = 0;
  const orig = M.claimBusy;
  M.claimBusy = async (repo, key, what) => {
    if (/^deploy dev/.test(String(what)) && ++claims === 1) {
      // il primo tentativo trova il ramo occupato; intanto (un'altra finestra) la task sceglie di fermarsi all'unione
      const reg = await M.loadRegistry(E.repo);
      reg.tasks.find(x => x.title === 'Attesa').stopAt = 'merge';
      await M.saveRegistry(E.repo, reg);
      return { ok: false, by: { what: 'merge altra task', pid: process.pid }, here: true };
    }
    return orig(repo, key, what);
  };
  t.after(() => { M.claimBusy = orig; });
  A = await doneTask(E, 'Attesa');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(async () => claims >= 1, 'il primo tentativo ha trovato il ramo occupato');
  await E.wait(async () => E.pubs().length > 0 || (await E.events()).some(e => /nessuna arriva più a DEV/.test(e.text || '')), 'il nuovo tentativo ha deciso');
  await sleep(1500);
  assert.deepStrictEqual(E.pubs(), [], 'pubblicato su DEV con il punto di arrivo «fermati all\'unione» scelto durante l\'attesa');
  assert.strictEqual(claims, 1, 'il nuovo tentativo non riprende nemmeno il ramo');
});

test('D3 controprova: senza cambi durante l\'attesa il nuovo tentativo pubblica, una volta', { timeout: 180000 }, async t => {
  const E = setup(t);
  await open(E);
  await E.save(`${E.logLine} staging`);
  let claims = 0;
  const orig = M.claimBusy;
  M.claimBusy = async (repo, key, what) => (/^deploy dev/.test(String(what)) && ++claims === 1 ? { ok: false, by: { what: 'merge altra task', pid: process.pid }, here: true } : orig(repo, key, what));
  t.after(() => { M.claimBusy = orig; });
  const A = await doneTask(E, 'Normale');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV partito al nuovo tentativo');
  await sleep(800);
  assert.deepStrictEqual([E.pubs(), claims], [['dev'], 2]);
});

// ---------- Ciclo 5: le modifiche unite toccano quello che la pubblicazione usa ----------
async function doneTaskWith(E, title, files) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(t.worktree, f)), { recursive: true }); fs.writeFileSync(path.join(t.worktree, f), c); }
  E.status(t.worktree, { step: 'done', state: 'done' }); await E.refresh();
  return t;
}
const TOUCH = /toccano file da cui dipende la pubblicazione/;
async function savedOk(E, c) {
  const now = dd.devRiskInfo(E.repo, c);
  assert.strictEqual(now.risk, null, JSON.stringify(now));
  await open(E, { deploy: { dev: c }, deployUrl: { dev: '' }, deployCheck: { dev: { cmd: c, key: now.key, risk: null, rules: dd.RULES } } });
}
test('R5-5 l\'unione cambia un modulo che lo script di DEV importa: DEV non parte da solo, con il file nel motivo; un\'unione che non lo tocca pubblica', { timeout: 180000 }, async t => {
  const E = setup(t);
  const logp = path.join(E.root, 'pubblicati.txt').replace(/\\/g, '/');
  E.put('pub-dev.js', `require('./cfg');\nrequire('fs').appendFileSync(${JSON.stringify(logp)}, process.env.MAAT_DEPLOY_ENV + '\\n');\n`);
  E.put('cfg.js', 'module.exports = "staging.example.com";\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'script di DEV');
  await savedOk(E, 'node pub-dev.js');
  const A = await doneTaskWith(E, 'Cambia cfg', { 'cfg.js': 'module.exports = "staging2.example.com";\n' });
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || E.shown(TOUCH), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV partito da solo dopo un cambio di un file che la pubblicazione legge');
  assert.ok(E.shown(/toccano file da cui dipende la pubblicazione \(cfg\.js\)/), E.f.shown.join('\n'));
  assert.ok(E.f.buttons.some(b => TOUCH.test(b.msg) && b.items.includes('Pubblica su DEV…')), 'con la pubblicazione a mano');
  assert.ok((await E.events()).some(e => TOUCH.test(e.text || '')), 'nel registro');
  // revisione del ciclo 6: l'unione dopo, che non lo tocca, non riapre il blocco (il cfg.js di prima non è controllato)
  const n0 = E.f.shown.length;
  // un commit a mano fra le due unioni: senza il blocco ricordato (devGuard) il confronto si fermerebbe lì
  E.put('nota.txt', 'x\n'); sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'a mano');
  const B = await doneTaskWith(E, 'Altro', { 'altro.txt': 'x\n' });
  await E.wait(() => E.task(B.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || E.f.shown.slice(n0).some(s => TOUCH.test(s)), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'il blocco resta finché DEV non riesce');
  assert.ok(E.f.shown.slice(n0).some(s => /\(cfg\.js\).*Finché una pubblicazione su DEV/.test(s)), E.f.shown.slice(n0).join('\n'));
  // pubblicata a mano: il blocco si chiude, l'unione dopo pubblica da sola
  E.answers.push('Pubblica su DEV');
  await E.f.send({ type: 'action', action: 'deploy', project: E.repo, arg: 'dev' });
  await E.wait(() => E.pubs().length === 1, 'DEV a mano');
  const C = await doneTaskWith(E, 'Ancora', { 'ancora.txt': 'x\n' });
  await E.wait(() => E.task(C.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 2, 'DEV partito da solo');
  assert.deepStrictEqual(E.pubs(), ['dev', 'dev']);
});
test('R5-6 package.json: una dipendenza cambiata non ferma DEV, uno script cambiato sì; un file di rilascio non letto (scripts/) ferma DEV', { timeout: 240000 }, async t => {
  const E = setup(t);
  E.put('package.json', JSON.stringify({ name: 'n', scripts: { 'deploy:dev': E.logLine } }, null, 2));
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'pacchetto');
  await savedOk(E, 'npm run deploy:dev');
  const A = await doneTaskWith(E, 'Dipendenza', { 'package.json': JSON.stringify({ name: 'n', scripts: { 'deploy:dev': E.logLine }, dependencies: { x: '1.0.0' } }, null, 2) });
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1 || E.shown(TOUCH), 'un esito');
  assert.deepStrictEqual(E.pubs(), ['dev'], 'una dipendenza non ferma DEV: ' + E.f.shown.join('\n'));
  const B = await doneTaskWith(E, 'Script', { 'package.json': JSON.stringify({ name: 'n', scripts: { 'deploy:dev': E.logLine, 'postdeploy:dev': 'echo fatto' }, dependencies: { x: '1.0.0' } }, null, 2) });
  await E.wait(() => E.task(B.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 1 || E.shown(TOUCH), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), ['dev'], 'uno script cambiato ferma DEV');
  assert.ok(E.shown(/toccano file da cui dipende la pubblicazione \(package\.json\)/), E.f.shown.join('\n'));
  const n = E.f.shown.length;
  const C = await doneTaskWith(E, 'Rilascio', { 'scripts/push.sh': '#!/bin/bash\necho\n' });
  await E.wait(() => E.task(C.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 1 || E.f.shown.slice(n).some(s => TOUCH.test(s)), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), ['dev'], 'un file di rilascio cambiato ferma DEV');
  // dall'ultima pubblicazione riuscita: anche il package.json dell'unione di prima, non pubblicata
  assert.ok(E.f.shown.slice(n).some(s => TOUCH.test(s) && /scripts\/push\.sh/.test(s)), E.f.shown.slice(n).join('\n'));
});
