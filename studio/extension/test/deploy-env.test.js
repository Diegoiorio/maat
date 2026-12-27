'use strict';
require('./lang-it');
// MAAT-06: i comandi di pubblicazione riconosciuti dai file del progetto. Prima si guardava solo il NOME: uno script
// generico «deploy» che fa «npx vercel --prod --yes» era proposto anche per DEV, dove parte da solo dopo ogni unione.
// Ora conta anche quello che fa: un comando che indica solo la produzione non si propone mai per DEV; uno che non dice
// l'ambiente è segnato; salvarne uno di produzione per DEV chiede una conferma specifica, una volta, al salvataggio.
// Nessuna pubblicazione vera: i comandi sono finti e scrivono in un file temporaneo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const DD = require('../lib/deploy-detect');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-denv-')));
const pkg = (dir, scripts) => fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts }));
const cmds = list => list.map(x => x.cmd);

test('MAAT-06 script generico «deploy» che pubblica in produzione: mai proposto per DEV, proposto per la produzione', () => {
  const d = tmp();
  pkg(d, { deploy: 'npx vercel --prod --yes' });
  const g = DD.detect(d);
  assert.ok(!cmds(g.dev).includes('npm run deploy'), 'non per DEV: ' + JSON.stringify(g.dev));
  const p = g.prod.find(x => x.cmd === 'npm run deploy');
  assert.ok(p && !p.ambiguous, 'per la produzione, senza dubbi');
  for (const body of ['vercel deploy --production', 'bash push.sh prod', 'NODE_ENV=production node pub.js', 'firebase deploy --project live', 'node deploy.js --env=prod']) {
    pkg(d, { deploy: body });
    assert.ok(!cmds(DD.detect(d).dev).includes('npm run deploy'), `«${body}» non per DEV`);
  }
});

test('MAAT-06 comando ambiguo riconoscibile; indicazioni DEV nel corpo: DEV senza dubbi; parole dentro altre parole non contano', () => {
  const d = tmp();
  pkg(d, { deploy: 'node scripts/publish-products.js' }); // «products» non è «prod»
  let g = DD.detect(d);
  assert.ok(g.dev.find(x => x.cmd === 'npm run deploy').ambiguous, 'generico senza indicazioni: ambiguo per DEV');
  assert.ok(g.prod.find(x => x.cmd === 'npm run deploy').ambiguous, 'e per la produzione');
  pkg(d, { deploy: 'wrangler deploy --env staging' });
  g = DD.detect(d);
  const dv = g.dev.find(x => x.cmd === 'npm run deploy');
  assert.ok(dv && !dv.ambiguous, 'staging nel corpo: DEV');
  assert.ok(!cmds(g.prod).includes('npm run deploy'), 'e non per la produzione');
  pkg(d, { deploy: 'deploy.sh --stage staging && deploy.sh --stage prod' }); // tutti e due
  g = DD.detect(d);
  const both = g.dev.find(x => x.cmd === 'npm run deploy');
  assert.ok(both && both.ambiguous && both.prodHint, 'tutti e due: ambiguo e segnato');
  // nome DEV ma corpo di produzione: proposto per DEV solo segnato, mai come comando sicuro
  pkg(d, { 'deploy:staging': 'npx vercel --prod --yes' });
  g = DD.detect(d);
  const st = g.dev.find(x => x.cmd === 'npm run deploy:staging');
  assert.ok(st && st.ambiguous && st.prodHint, 'segnato: ' + JSON.stringify(st));
  // i nomi che dicono l'ambiente, con corpi coerenti: come prima
  pkg(d, { 'deploy:dev': 'vercel deploy', 'deploy:prod': 'vercel deploy --prod' });
  g = DD.detect(d);
  assert.deepStrictEqual(g.dev.filter(x => x.cmd === 'npm run deploy:dev').map(x => !!x.ambiguous), [false]);
  assert.deepStrictEqual(g.prod.filter(x => x.cmd === 'npm run deploy:prod').map(x => !!x.ambiguous), [false]);
});

test('MAAT-06 nome e corpo in disaccordo: «deploy:staging» che fa --prod mai come DEV sicuro; «deploy:prod» che va in staging segnato', () => {
  const d = tmp();
  for (const body of ['npx vercel --prod --yes', 'vercel deploy --production', 'firebase deploy --project production', 'fly deploy --app shop-prod']) {
    pkg(d, { 'deploy:staging': body });
    const st = DD.detect(d).dev.find(x => x.cmd === 'npm run deploy:staging');
    assert.ok(st && st.ambiguous && st.prodHint, `«${body}»: segnato, mai DEV sicuro: ${JSON.stringify(st)}`);
    assert.strictEqual(DD.devRisk(d, 'npm run deploy:staging'), 'prod', 'al salvataggio per DEV: conferma');
  }
  pkg(d, { 'deploy:prod': 'wrangler deploy --env staging' });
  const p = DD.detect(d).prod.find(x => x.cmd === 'npm run deploy:prod');
  assert.ok(p && p.ambiguous, 'nome di produzione, corpo di prova: segnato');
});

test('MAAT-06 Makefile e script nelle cartelle: conta quello che fanno', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'Makefile'), 'build:\n\tnpm run build\n\ndeploy:\n\tnpx vercel --prod --yes\n\nrelease_staging:\n\tnpx vercel deploy\n');
  fs.mkdirSync(path.join(d, 'script'));
  fs.writeFileSync(path.join(d, 'script', 'deploy.sh'), '#!/bin/sh\nrsync -a dist/ server:/srv/www\nssh server systemctl restart app --production\n');
  fs.writeFileSync(path.join(d, 'script', 'release.sh'), '#!/bin/sh\necho pubblico\n');
  const g = DD.detect(d);
  assert.ok(!cmds(g.dev).includes('make deploy'), 'make deploy (--prod): non per DEV');
  assert.ok(cmds(g.prod).includes('make deploy'));
  assert.ok(!cmds(g.dev).includes('bash script/deploy.sh'), 'deploy.sh con production: non per DEV');
  assert.ok(g.dev.find(x => x.cmd === 'bash script/release.sh').ambiguous, 'release.sh senza indicazioni: ambiguo');
  assert.ok(cmds(g.dev).includes('make release_staging'));
});

test('MAAT-06 piattaforme note: anteprima per DEV, --prod solo per la produzione (come prima)', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'vercel.json'), '{}');
  fs.writeFileSync(path.join(d, 'netlify.toml'), '');
  const g = DD.detect(d);
  assert.ok(!g.dev.some(x => /--prod/.test(x.cmd)), 'nessun --prod fra le proposte per DEV');
  assert.ok(cmds(g.dev).includes('npx vercel deploy --yes') && cmds(g.prod).includes('npx vercel deploy --prod --yes'));
});

test('MAAT-06 devRisk: il comando scritto a mano o lo script che esegue', () => {
  const d = tmp();
  pkg(d, { deploy: 'npx vercel --prod --yes', 'deploy:staging': 'vercel deploy', ship: 'echo go' });
  assert.strictEqual(DD.devRisk(d, 'npx vercel --prod --yes'), 'prod', 'scritto a mano');
  assert.strictEqual(DD.devRisk(d, 'npm run deploy'), 'prod', 'lo script fa --prod');
  assert.strictEqual(DD.devRisk(d, 'npm run deploy:staging'), null, 'staging');
  assert.strictEqual(DD.devRisk(d, 'npm run ship'), 'ambiguous', 'generico');
  assert.strictEqual(DD.devRisk(d, 'bash script/deploy-dev.sh'), null, 'dice DEV');
  assert.strictEqual(DD.devRisk(d, 'node pubblica.js'), null, 'niente da dire: non riconosciuto, nessuna indicazione');
});

// --- nell'estensione, con git vero e un DEV finto ---
function setup(t, config = {}) {
  const root = tmp();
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
  // il comando finto: scrive l'ambiente nel file; « --prod» in coda è solo un argomento in più, che lo fa sembrare di produzione
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, modals, refresh, status, cmd, pubs, task, wait };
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
const DEV_MSG = /sembra pubblicare in PRODUZIONE/;

test('MAAT-06 salvare per DEV un comando di produzione: conferma specifica una volta al salvataggio; «no» ⇒ non salvato; poi DEV automatico senza domande', { timeout: 180000 }, async t => {
  const E = setup(t);
  await open(E);
  const prodCmd = `${E.cmd} --prod`;
  // rifiutata (o finestra chiusa): non salvato
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: prodCmd, url: '' } });
  assert.strictEqual(E.modals.filter(m => DEV_MSG.test(m)).length, 1, 'chiesto');
  assert.ok(!((await S.loadSettings(E.repo)).deploy || {}).dev, 'non salvato senza conferma');
  // confermata: salvato e ricordato
  E.answers.push({ match: DEV_MSG, reply: 'Salva per DEV' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: prodCmd, url: '' } });
  assert.strictEqual((await S.loadSettings(E.repo)).deploy.dev, prodCmd, 'salvato con la conferma');
  // salvato di nuovo uguale: nessuna domanda
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: prodCmd, url: '' } });
  assert.strictEqual(E.modals.filter(m => DEV_MSG.test(m)).length, 2, 'una sola domanda per la conferma, non al nuovo salvataggio');
  // configurazione consapevole: unione e DEV da soli, senza domande
  const n = E.modals.length;
  const A = await doneTask(E, 'Coupon');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV partito da solo');
  assert.deepStrictEqual(E.pubs(), ['dev']);
  assert.strictEqual(E.modals.length, n, 'nessuna domanda alla pubblicazione');
});

// ciclo 3 (J1): prima «pubblicano come prima, senza domande». Un comando di DEV con --prod mai controllato non parte più
// da solo dopo un'unione: l'avviso lo dice, nessuna domanda modale, impostazioni intatte
test('MAAT-06 impostazioni di una versione di prima (comando di DEV con --prod, senza conferma registrata): DEV non parte da solo, nessuna domanda, impostazioni intatte', { timeout: 180000 }, async t => {
  const E = setup(t);
  // scritte da una versione di prima: solo deploy.dev, nessun segno di conferma
  await S.saveSettings(E.repo, { testCommand: 'node t.js', deploy: { dev: `${E.cmd} --prod` }, deployUrl: { dev: '' } });
  await open(E);
  const A = await doneTask(E, 'Vecchia');
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length > 0 || E.f.shown.some(s => /mai stato controllato/.test(String(s))), 'un esito');
  await sleep(800);
  assert.deepStrictEqual(E.pubs(), [], 'DEV partito da solo con --prod mai controllato');
  assert.ok(E.f.shown.some(s => /mai stato controllato.*PRODUZIONE/.test(String(s))), 'detto perché');
  assert.deepStrictEqual(E.modals, [], 'nessuna domanda');
  assert.strictEqual((await S.loadSettings(E.repo)).deploy.dev, `${E.cmd} --prod`, 'impostazioni intatte');
});

// (0.19.4, agente B: l'ambiguo non è più «salvato con un avviso dopo» ma chiede conferma PRIMA, come chiede il protocollo
// MAAT-06: annullata non salva niente, confermata salva; il resto dell'attesa è quello di prima)
test('MAAT-06 comando per DEV che dice DEV, o per la produzione: nessuna domanda; ambiguo: conferma prima del salvataggio', { timeout: 120000 }, async t => {
  const E = setup(t);
  pkg(E.repo, { 'deploy:staging': 'echo s', ship: 'echo go' });
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'script');
  await open(E);
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: 'npm run deploy:staging', url: '' } });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'prod', cmd: 'npx vercel deploy --prod --yes', url: '' } });
  assert.deepStrictEqual(E.modals, [], 'nessuna domanda');
  assert.ok(!E.f.shown.some(s => /ambiente non determinabile/.test(String(s))));
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: 'npm run ship', url: '' } });
  assert.ok(E.f.shown.some(s => /ambiente non determinabile/.test(String(s))), 'detto');
  assert.strictEqual(E.modals.filter(m => /ambiente non determinabile/.test(m)).length, 1, 'una domanda, prima di salvare');
  assert.strictEqual((await S.loadSettings(E.repo)).deploy.dev, 'npm run deploy:staging', 'senza risposta: resta il comando di prima');
  E.answers.push({ match: /ambiente non determinabile/, reply: 'Salva per DEV' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: 'npm run ship', url: '' } });
  const s = await S.loadSettings(E.repo);
  assert.strictEqual(s.deploy.dev, 'npm run ship');
  assert.strictEqual(s.deploy.prod, 'npx vercel deploy --prod --yes');
});

// integrazione: compilare «per la produzione» non vuol dire pubblicare in produzione
test('MAAT-06 impostazioni di compilazione (NODE_ENV=production, --mode production) non fanno sembrare produzione un comando DEV', () => {
  const DD = require('../lib/deploy-detect');
  assert.strictEqual(DD.bodyEnv('NODE_ENV=production npm run build && rsync -a dist/ server:/srv/staging'), 'dev');
  assert.strictEqual(DD.bodyEnv('vite build --mode production && netlify deploy'), null);
  assert.strictEqual(DD.bodyEnv('NODE_ENV=production npm run build && vercel --prod'), 'prod', 'il --prod della pubblicazione conta ancora');
});
