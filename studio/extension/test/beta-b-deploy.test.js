'use strict';
// MAAT-06 (0.19.4) e D17. Un comando di DEV parte da solo dopo ogni unione automatica: deve essere chiaro, prima di
// salvarlo, se pubblica in produzione o se non si capisce. Che cosa si controlla: il rischio e l'impronta calcolati da
// lib/deploy-detect.js (mai eseguendo il comando) e, nell'estensione con git vero e un DEV finto che scrive in un file,
// le impostazioni salvate, le domande fatte e le pubblicazioni avvenute.
// D17: (a) un comando che entra in un sottopacchetto (cd, -w, --filter, workspace, --prefix, make -C) va seguito nella
// cartella giusta, o detto ambiguo; (b) un echo che scrive in un file (> >> tee) scrive configurazione e conta.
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
const dd = require('../lib/deploy-detect');

const mk = files => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bb-deploy-'))); for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } return d; };
const pj = scripts => JSON.stringify({ scripts });
// la condizione di extension.js devDrift: impronta diversa e rischio prod/ambiguous ⇒ DEV non parte da solo
const drift = (saved, now) => now.key !== saved.key && (now.risk === 'prod' || now.risk === 'ambiguous');
// lo script del sottopacchetto passa da una pubblicazione di prova a una di produzione: DEV non deve partire da solo
function subCase(files, cmd, file, prodBody) {
  const d = mk(files);
  const saved = dd.devRiskInfo(d, cmd);
  fs.writeFileSync(path.join(d, file), prodBody);
  return { d, saved, now: dd.devRiskInfo(d, cmd) };
}
const WS = { 'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }) };
const WEB = (s = 'vercel deploy --yes') => JSON.stringify({ name: 'web', scripts: { 'deploy:staging': s } });

// ---------- D17 (a): i sottopacchetti ----------
const SUB = [
  ['cd apps/web && npm run deploy:staging'],
  ['npm run deploy:staging -w apps/web'],
  ['npm run deploy:staging --workspace apps/web'],
  ['npm run deploy:staging --workspace=web'],
  ['npm --prefix apps/web run deploy:staging'],
  ['pnpm --filter web run deploy:staging'],
  ['pnpm -F ./apps/web deploy:staging'],
  ['pnpm -C apps/web run deploy:staging'],
  ['yarn workspace web run deploy:staging'],
  ['yarn workspace web deploy:staging'],
  ['yarn --cwd apps/web deploy:staging'],
  ['bun --cwd apps/web run deploy:staging'],
];
for (const [cmd] of SUB) {
  test(`D17-a «${cmd}»: si segue lo script del sottopacchetto; diventato di produzione ⇒ DEV fermo`, () => {
    const { saved, now } = subCase({ ...WS, 'apps/web/package.json': WEB() }, cmd, 'apps/web/package.json', WEB('vercel deploy --prod --yes'));
    assert.strictEqual(saved.risk, null, 'lo script del pacchetto dice solo «staging»: nessuna domanda ' + JSON.stringify(saved));
    assert.ok(!saved.unresolved, 'seguito');
    assert.strictEqual(now.risk, 'prod', 'adesso pubblica in produzione: ' + JSON.stringify(now));
    assert.ok(drift(saved, now), 'DEV partirebbe da solo verso la produzione');
  });
}
test('D17-a «make -C infra deploy-staging» e «cd infra && ./deploy.sh staging»: la cartella giusta', () => {
  const files = { 'infra/Makefile': 'deploy-staging:\n\trsync -a dist/ staging:/srv\n', 'infra/deploy.sh': '#!/bin/bash\nrsync -a dist/ staging:/srv\n', 'deploy.sh': '#!/bin/bash\necho root\n' };
  const a = subCase(files, 'make -C infra deploy-staging', 'infra/Makefile', 'deploy-staging:\n\trsync -a dist/ prod:/srv\n');
  assert.strictEqual(a.saved.risk, null, JSON.stringify(a.saved));
  assert.ok(drift(a.saved, a.now), 'make -C (il nome dell\'obiettivo dice staging, la ricetta prod: ambiguo, e DEV si ferma): ' + JSON.stringify(a.now));
  const b = subCase(files, 'cd infra && ./deploy.sh staging', 'infra/deploy.sh', '#!/bin/bash\nrsync -a dist/ prod:/srv\n');
  assert.strictEqual(b.saved.risk, null, JSON.stringify(b.saved));
  assert.ok(drift(b.saved, b.now) && b.now.risk === 'prod', 'cd + script: ' + JSON.stringify(b.now));
});
test('D17-a uno script che torna alla radice («cd "$(dirname "$0")/.."») e lì richiama npm: seguito dentro il progetto', () => {
  const files = { 'package.json': pj({ 'push:staging': 'firebase deploy --only hosting:staging' }), 'scripts/deploy-dev.sh': '#!/bin/bash\nset -e\ncd "$(dirname "$0")/.."\nnpm run push:staging\n' };
  const r = subCase(files, 'bash scripts/deploy-dev.sh', 'package.json', pj({ 'push:staging': 'firebase deploy --only hosting:production' }));
  assert.strictEqual(r.saved.risk, null, JSON.stringify(r.saved));
  assert.ok(!r.saved.unresolved, 'la cartella dello script si sa');
  assert.ok(drift(r.saved, r.now), JSON.stringify(r.now));
});
test('D17-a cartella che non si può seguire senza eseguire niente: ambiguo (che ora chiede conferma), mai «niente da dire»', () => {
  const d = mk({ ...WS, 'apps/web/package.json': WEB(), '../fuori-package.json': '' });
  for (const cmd of ['cd $APP_DIR && npm run deploy:staging', 'cd ~ && npm run deploy:staging', 'cd /srv/app && npm run deploy:staging', 'cd ../altro && npm run deploy:staging', 'bash ../deploy-staging.sh', 'bash /opt/deploy-staging.sh', 'make -C $DIR deploy-staging']) {
    const r = dd.devRiskInfo(d, cmd);
    assert.strictEqual(r.risk, 'ambiguous', `«${cmd}»: ${JSON.stringify(r)}`);
    assert.ok(Array.isArray(r.unresolved) && r.unresolved.length, `«${cmd}»: il motivo`);
  }
  // ciclo 2 di revisione (0.19.4): un pacchetto non individuato, o tutti i pacchetti (-r, --workspaces: i motivi dei
  // workspace non si espandono tutti), vuol dire codice che non si legge: ambiguo anche con un nome che dice DEV, come
  // prima della revisione E (un pacchetto non visto può pubblicare in produzione). Il motivo resta in unresolved.
  for (const cmd of ['pnpm -r run deploy:staging', 'npm run deploy:staging --workspaces', 'pnpm --filter "web..." run deploy:staging', 'yarn workspace sconosciuto run deploy:staging']) {
    const r = dd.devRiskInfo(d, cmd);
    assert.strictEqual(r.risk, 'ambiguous', `«${cmd}»: ${JSON.stringify(r)}`);
    assert.ok(Array.isArray(r.unresolved) && r.unresolved.length, `«${cmd}»: il motivo`);
  }
});
test('D17-a fuori dal progetto non si legge niente: un «..» che esce resta non seguito', () => {
  const outer = mk({ 'package.json': pj({ 'deploy:staging': 'vercel deploy --prod' }) });
  const d = path.join(outer, 'progetto'); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'package.json'), pj({}));
  const exp = dd.expandText(d, 'cd .. && npm run deploy:staging');
  assert.ok(!/vercel deploy --prod/.test(exp), 'il package.json di fuori non si legge: ' + exp);
  assert.strictEqual(dd.devRiskInfo(d, 'cd .. && npm run deploy:staging').risk, 'ambiguous');
});
test('D17-a i comandi di sempre (senza cartelle) danno la stessa impronta e lo stesso rischio di prima', () => {
  const d = mk({ 'package.json': pj({ 'deploy:staging': 'vercel deploy', deploy: 'npx vercel --prod --yes', ship: 'echo go', 'push:dev': 'bash scripts/push.sh dev' }), 'scripts/push.sh': '#!/bin/bash\nrsync -a dist/ dev:/srv\n', Makefile: 'deploy-dev: build\n\trsync -a dist/ dev:/srv\nbuild:\n\tnpm run build\n' });
  assert.strictEqual(dd.devRisk(d, 'npm run deploy:staging'), null);
  assert.strictEqual(dd.devRisk(d, 'npm run deploy'), 'prod');
  assert.strictEqual(dd.devRisk(d, 'npm run ship'), 'ambiguous');
  assert.strictEqual(dd.devRisk(d, 'npm run push:dev'), null);
  assert.strictEqual(dd.devRisk(d, 'make deploy-dev'), null);
  assert.ok(!dd.devRiskInfo(d, 'npm run push:dev').unresolved && !dd.devRiskInfo(d, 'make deploy-dev').unresolved);
  // l'impronta di un comando come questi non cambia per una cartella: è quella del testo e di quello che esegue
  const k = dd.devRiskInfo(d, 'npm run push:dev').key;
  assert.strictEqual(dd.devRiskInfo(d, 'npm run push:dev').key, k, 'stabile');
});

// ---------- D17 (b): echo che scrive configurazione ----------
test('D17-b «echo "DEPLOY_HOST=…" > .deploy.env» (anche >>, tee, printf) conta nel testo e nell\'impronta', () => {
  for (const [w, label] of [[h => `echo "DEPLOY_HOST=${h}" > .deploy.env`, '>'], [h => `echo "DEPLOY_HOST=${h}" >> .deploy.env`, '>>'], [h => `printf 'DEPLOY_HOST=%s\\n' ${h} > .deploy.env`, 'printf'], [h => `echo "DEPLOY_HOST=${h}" | tee .deploy.env`, 'tee']]) {
    const d = mk({ 'package.json': pj({ 'deploy:dev': 'bash scripts/deploy-dev.sh' }) });
    const put = h => fs.writeFileSync(path.join(d, 'scripts/deploy-dev.sh'), `#!/bin/bash\nset -e\n${w(h)}\nnpm run build\nnode scripts/upload.js\n`);
    fs.mkdirSync(path.join(d, 'scripts'));
    put('staging.example.com'); const saved = dd.devRiskInfo(d, 'npm run deploy:dev');
    put('prod.example.com'); const now = dd.devRiskInfo(d, 'npm run deploy:dev');
    assert.ok(drift(saved, now), `${label}: DEV partirebbe da solo verso la produzione ${JSON.stringify([saved, now])}`);
  }
});
test('D17-b i messaggi restano messaggi: verso lo schermo o il nulla, o con «>» fra le virgolette, non cambiano l\'impronta', () => {
  const d = mk({ 'package.json': pj({ 'deploy:dev': 'bash scripts/deploy-dev.sh' }) });
  fs.mkdirSync(path.join(d, 'scripts'));
  const put = m => fs.writeFileSync(path.join(d, 'scripts/deploy-dev.sh'), `#!/bin/bash\necho "${m}" >&2\necho "${m}" > /dev/null\necho "${m} -> ok" 2>&1\nrsync -a dist/ dev:/srv\n`);
  put('Pubblico su staging'); const a = dd.devRiskInfo(d, 'npm run deploy:dev');
  put('Pubblico in production'); const b = dd.devRiskInfo(d, 'npm run deploy:dev');
  assert.strictEqual(a.key, b.key, 'solo il messaggio è cambiato');
  assert.strictEqual(b.risk, null, JSON.stringify(b));
});

// ---------- MAAT-06 nell'estensione ----------
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function setup(t, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bb-deploy-ext-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true }, config);
  const modals = [];
  const warn = f.vscode.window.showWarningMessage, info = f.vscode.window.showInformationMessage;
  f.vscode.window.showWarningMessage = (msg, o, ...rest) => { if (o && typeof o === 'object' && o.modal) modals.push(msg); return warn(msg, o, ...rest); };
  f.vscode.window.showInformationMessage = (msg, o, ...rest) => { if (o && typeof o === 'object' && o.modal) modals.push(msg); return info(msg, o, ...rest); };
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
  // il DEV finto: scrive l'ambiente nel file. Le parole in coda sono solo argomenti, che lo rendono ambiguo
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  const save = (c, env = 'dev') => f.send({ type: 'action', action: 'deploySave', project: repo, arg: { env, cmd: c, url: '' } });
  return { root, repo, f, answers, modals, refresh, status, cmd, log, pubs, task, wait, save };
}
async function open(E) {
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testCommand: 'node t.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.refresh();
}
async function doneTask(E, title) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase() + '.txt'), title + '\n');
  E.status(t.worktree, { step: 'done', state: 'done' }); await E.refresh();
  return t;
}
const AMB = /ambiente non determinabile/;

test('MAAT-06 comando ambiguo: domanda specifica PRIMA del salvataggio; annullata ⇒ resta la configurazione di prima, intatta; mai eseguito', { timeout: 120000 }, async t => {
  const E = setup(t);
  await open(E);
  const before = `${E.cmd} staging`;
  await E.save(before);
  assert.deepStrictEqual(E.modals, [], 'un comando che dice DEV: nessuna domanda');
  const s0 = await S.loadSettings(E.repo);
  assert.strictEqual(s0.deploy.dev, before);
  const amb = `${E.cmd} staging production`; // dice tutti e due: non si sa
  assert.strictEqual(dd.devRisk(E.repo, amb), 'ambiguous');
  await E.save(amb); // nessuna risposta (finestra chiusa)
  assert.strictEqual(E.modals.filter(m => AMB.test(m)).length, 1, 'chiesto prima');
  assert.ok(E.f.shown.some(m => /^DETTAGLIO .*partirebbe da solo dopo ogni unione automatica/.test(m)), 'detto che cosa succederebbe');
  const s1 = await S.loadSettings(E.repo);
  assert.deepStrictEqual([s1.deploy, s1.deployCheck, s1.deployAck || null], [s0.deploy, s0.deployCheck, s0.deployAck || null], 'niente salvato: configurazione di prima intatta');
  assert.deepStrictEqual(E.pubs(), [], 'mai eseguito per capirlo');
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /comando non salvato/.test(m.text)));
});

test('MAAT-06 comando ambiguo confermato: salvato e ricordato (nessuna domanda al nuovo salvataggio uguale), poi unione e DEV da soli', { timeout: 180000 }, async t => {
  const E = setup(t);
  await open(E);
  const amb = `${E.cmd} staging production`;
  E.answers.push({ match: AMB, reply: 'Salva per DEV' });
  await E.save(amb);
  const s = await S.loadSettings(E.repo);
  assert.strictEqual(s.deploy.dev, amb, 'salvato con la conferma');
  assert.deepStrictEqual(s.deployAck.devAmbiguous, { cmd: amb, key: dd.devRiskInfo(E.repo, amb).key }, 'conferma ricordata per questo comando e quello che esegue');
  assert.deepStrictEqual(E.pubs(), [], 'salvare non esegue niente');
  await E.save(amb);
  assert.strictEqual(E.modals.length, 1, 'una sola domanda');
  const A = await doneTask(E, 'Coupon');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV partito da solo');
  assert.deepStrictEqual(E.pubs(), ['dev']);
  assert.strictEqual(E.modals.length, 1, 'nessuna domanda alla pubblicazione');
});

test('MAAT-06 modifica significativa: un altro comando ambiguo, o lo stesso con uno script cambiato, si rivaluta', { timeout: 120000 }, async t => {
  const E = setup(t);
  fs.mkdirSync(path.join(E.repo, 'ops'));
  fs.writeFileSync(path.join(E.repo, 'ops', 'ship.sh'), '#!/bin/bash\nrsync -a dist/ staging:/srv\nrsync -a dist/ prod-mirror:/srv --dry-run\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'ops');
  await open(E);
  const c = 'bash ops/ship.sh';
  assert.strictEqual(dd.devRisk(E.repo, c), 'ambiguous');
  E.answers.push({ match: AMB, reply: 'Salva per DEV' });
  await E.save(c);
  assert.strictEqual(E.modals.length, 1);
  const k0 = dd.devRiskInfo(E.repo, c).key;
  // stesso comando, script cambiato (ancora ambiguo): domanda di nuovo
  fs.writeFileSync(path.join(E.repo, 'ops', 'ship.sh'), '#!/bin/bash\nrsync -a dist/ staging:/srv\nrsync -a dist/ prod-mirror:/srv\n');
  assert.notStrictEqual(dd.devRiskInfo(E.repo, c).key, k0);
  await E.save(c);
  assert.strictEqual(E.modals.length, 2, 'rivalutato: quello che esegue è cambiato');
  assert.strictEqual((await S.loadSettings(E.repo)).deployAck.devAmbiguous.key, k0, 'annullata: resta la conferma di prima, per lo script di prima');
  // un altro comando ambiguo: domanda
  await E.save(`${E.cmd} staging production`);
  assert.strictEqual(E.modals.length, 3, 'comando diverso: domanda');
});

test('MAAT-06 impostazioni di prima: un comando ambiguo (con l\'impronta che lo dice ambiguo, o senza impronta come nella 0.19.3) continua a pubblicare da solo e si risalva senza domande; senza impronta, la si registra al primo uso (ciclo 4)', { timeout: 180000 }, async t => {
  const E = setup(t);
  const amb = `${E.cmd} staging production`;
  // build intermedie della 0.19.4: salvato con l'avviso dopo, impronta registrata (ambiguo), nessuna conferma
  await S.saveSettings(E.repo, { testCommand: 'node t.js', deploy: { dev: amb }, deployUrl: { dev: '' }, deployCheck: { dev: { cmd: amb, key: dd.devRiskInfo(E.repo, amb).key, risk: 'ambiguous' } } });
  await open(E);
  const A = await doneTask(E, 'Vecchia');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV partito da solo, come prima');
  assert.deepStrictEqual(E.modals, [], 'nessuna domanda');
  // risalvato uguale (per esempio cambiando solo l'indirizzo): nessuna domanda, impostazioni equivalenti
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: amb, url: 'https://dev.example.com' } });
  assert.deepStrictEqual(E.modals, [], 'risalvato senza domande');
  assert.strictEqual((await S.loadSettings(E.repo)).deploy.dev, amb);
  // 0.19.3: senza impronta né conferma: ambiguo, non produzione: pubblica come prima, senza domande
  const F = setup(t);
  const amb2 = `${F.cmd} staging production`;
  await S.saveSettings(F.repo, { testCommand: 'node t.js', deploy: { dev: amb2 }, deployUrl: { dev: '' } });
  await open(F);
  // ciclo 5: risalvato prima della prima unione (nessuna impronta ancora): senza domande
  await F.f.send({ type: 'action', action: 'deploySave', project: F.repo, arg: { env: 'dev', cmd: amb2, url: 'https://dev.example.com' } });
  assert.deepStrictEqual(F.modals, [], 'impostazioni della 0.19.3 risalvate senza domande');
  await S.saveSettings(F.repo, { testCommand: 'node t.js', deploy: { dev: amb2 }, deployUrl: { dev: '' } }); // di nuovo senza impronta
  const B2 = await doneTask(F, 'Antica');
  await F.wait(() => F.task(B2.id).st === 'merged', 'unita da sola');
  await F.wait(() => F.pubs().length === 1, 'DEV partito da solo, come prima');
  assert.deepStrictEqual(F.modals, [], 'nessuna domanda');
  // ciclo 4: l'impronta di quello che esegue si registra al primo uso, con il suo rischio: un passo di produzione aggiunto
  // dopo (da una task) la cambia, e allora DEV non parte da solo
  const chk = ((await S.loadSettings(F.repo)).deployCheck || {}).dev || {};
  assert.deepStrictEqual([chk.cmd, chk.key, chk.risk, chk.rules], [amb2, dd.devRiskInfo(F.repo, amb2).key, 'ambiguous', dd.RULES], 'impronta registrata al primo uso');
});

test('MAAT-06 produzione evidente: mai DEV automatico senza la sua conferma; annullata ⇒ comando di prima intatto', { timeout: 120000 }, async t => {
  const E = setup(t);
  await open(E);
  await E.save(`${E.cmd} staging`);
  await E.save(`${E.cmd} --prod`);
  assert.strictEqual(E.modals.filter(m => /sembra pubblicare in PRODUZIONE/.test(m)).length, 1);
  assert.strictEqual((await S.loadSettings(E.repo)).deploy.dev, `${E.cmd} staging`, 'resta il comando di prima');
  assert.deepStrictEqual(E.pubs(), []);
});
