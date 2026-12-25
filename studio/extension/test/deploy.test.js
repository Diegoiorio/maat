'use strict';
require('./lang-it');
// Pubblicazione dopo l'unione (0.18.2): comandi scelti dall'utente per DEV e produzione; DEV con conferma; la produzione
// solo dopo un DEV riuscito sullo stesso commit, con conferma; l'esito (commit, ramo, uscita) in deploy.json; le task
// unite risultano «in DEV» / «in produzione» dal commit pubblicato.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const S = require('../lib/studio');
const A = require('../lib/actions');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('pubblica su DEV con conferma, poi in produzione solo sullo stesso commit', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-deploy-')));
  const repo = path.join(root, 'negozio'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const claudeHome = path.join(root, 'claude-home'); fs.mkdirSync(claudeHome);
  process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;
  // il comando di pubblicazione: scrive dove e cosa ha pubblicato (variabili date da Maat Studio)
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + ' ' + process.env.MAAT_COMMIT + '\\n'); console.log('fatto')" "${log.replace(/\\/g, '/')}"`;
  // una task unita, per vedere «in DEV»
  const t = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  fs.writeFileSync(path.join(t.worktree, 'c.txt'), 'c\n');
  await A.mergeTask(repo, t.id);
  await A.removeTask(repo, t.id);

  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    const proj = () => last(f).projects.find(p => p.repo === repo);
    // senza comando: «Pubblica» chiede il comando; vuoto = niente
    answers.push(cmd);
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'dev' });
    assert.strictEqual((await S.loadSettings(repo)).deploy.dev, cmd);
    // la produzione prima di DEV: rifiutata, niente gira
    answers.push('prod-cmd-finto');
    await f.send({ type: 'action', action: 'deploySetup', project: repo, arg: 'prod' });
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'prod' });
    assert.ok(f.shown.some(m => /Prima pubblica su DEV/.test(m)), f.shown.join('\n'));
    assert.ok(!fs.existsSync(log));
    // DEV annullato alla conferma: niente gira
    answers.push(undefined);
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'dev' });
    assert.ok(f.shown.some(m => /Pubblicare su DEV il commit [0-9a-f]{8} di «main»\?/.test(m)), f.shown.join('\n'));
    assert.ok(!fs.existsSync(log));
    // DEV confermato
    answers.push('Pubblica su DEV');
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'dev' });
    const head = sh(repo, 'rev-parse', 'HEAD');
    assert.strictEqual(fs.readFileSync(log, 'utf8'), `dev ${head}\n`);
    const dj = JSON.parse(fs.readFileSync(path.join(await S.home(repo), 'deploy.json'), 'utf8'));
    assert.strictEqual(dj.dev.commit, head); assert.strictEqual(dj.dev.ok, true); assert.strictEqual(dj.dev.branch, 'main');
    assert.match(dj.dev.tail, /fatto/);
    await f.send({ type: 'ready' });
    const tt = proj().tasks.find(x => x.title === 'Coupon');
    assert.strictEqual(tt.inDev, true, 'la task unita è nel commit pubblicato su DEV');
    assert.ok(!tt.inProd);
    // un commit nuovo: la produzione rifiuta (in DEV c'è un altro commit)
    fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'altro');
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'prod' });
    assert.ok(f.shown.some(m => /In DEV c'è il commit/.test(m)), f.shown.join('\n'));
    // di nuovo DEV sul commit nuovo, poi la produzione con il comando vero e la conferma
    answers.push('Pubblica su DEV');
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'dev' });
    await f.send({ type: 'action', action: 'deploySetup', project: repo, arg: 'prod' }); // il campo propone il comando attuale
    answers.length = 0;
    answers.push(cmd);
    await f.send({ type: 'action', action: 'deploySetup', project: repo, arg: 'prod' });
    // conferma della produzione rifiutata: niente gira
    answers.push(undefined);
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'prod' });
    assert.ok(!/^prod /m.test(fs.readFileSync(log, 'utf8')), 'senza conferma la produzione non parte');
    answers.push('Pubblica in produzione');
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'prod' });
    const head2 = sh(repo, 'rev-parse', 'HEAD');
    assert.ok(fs.readFileSync(log, 'utf8').trim().split('\n').includes(`prod ${head2}`), fs.readFileSync(log, 'utf8'));
    assert.ok(f.shown.some(m => /Pubblicare in PRODUZIONE il commit/.test(m)));
    await f.send({ type: 'ready' });
    assert.strictEqual(proj().tasks.find(x => x.title === 'Coupon').inProd, true);
    // un comando che fallisce: esito non riuscito registrato e detto, mai «Pubblicato»
    answers.push('node -e "process.exit(3)"');
    await f.send({ type: 'action', action: 'deploySetup', project: repo, arg: 'dev' });
    answers.push('Pubblica su DEV');
    await f.send({ type: 'action', action: 'deploy', project: repo, arg: 'dev' });
    assert.ok(f.shown.some(m => /Pubblicazione su DEV non riuscita \(codice 3\)/.test(m)), f.shown.join('\n'));
    const dj2 = JSON.parse(fs.readFileSync(path.join(await S.home(repo), 'deploy.json'), 'utf8'));
    assert.strictEqual(dj2.dev.ok, false); assert.strictEqual(dj2.dev.code, 3);
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
  }
});
