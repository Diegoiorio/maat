'use strict';
require('./lang-it');
// Il ramo principale del progetto. Prima era sempre main: con la cartella del progetto su develop (molti commit avanti),
// una task partiva da main, l'agente fondeva develop nella task e il pannello contava migliaia di file; unendo, tutto
// develop finiva in main. Ora: ramo principale scelto per progetto, avviso alla creazione, blocco all'unione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const G = require('../lib/git');
const A = require('../lib/actions');
const S = require('../lib/studio');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
function repoWithDevelop() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-base-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  sh(repo, 'checkout', '-q', '-b', 'develop');
  for (const n of [1, 2, 3]) { fs.writeFileSync(path.join(repo, `d${n}.txt`), `${n}\n`); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', `develop ${n}`); }
  return { root, repo };
}

test('git: ramo avanti al principale, commit estranei in una task, ramo principale scelto', async () => {
  const { repo } = repoWithDevelop();
  assert.strictEqual(await G.mainBranch(repo), 'main');
  assert.deepStrictEqual(await G.aheadOfBase(repo, 'main'), { branch: 'develop', ahead: 3 });
  const t = await A.createTask(repo, { request: 'Percentuali', mode: 'free' });
  assert.strictEqual(sh(t.worktree, 'rev-parse', 'HEAD'), sh(repo, 'rev-parse', 'main'), 'parte dal ramo principale');
  assert.strictEqual(await G.foreignCommits(repo, 'main', t.branch), 0);
  // l'agente fonde develop nella cartella della task, poi fa un suo commit
  sh(t.worktree, 'merge', '-q', '--ff-only', 'develop');
  fs.writeFileSync(path.join(t.worktree, 'mio.txt'), 'x\n'); sh(t.worktree, 'add', '-A'); sh(t.worktree, 'commit', '-q', '-m', 'mio');
  assert.strictEqual(await G.foreignCommits(repo, 'main', t.branch), 3, 'i tre commit di develop non sono della task');
  // develop come ramo principale: lì la task ha solo il suo commit
  await S.saveSettings(repo, { ...(await S.loadSettings(repo)), baseBranch: 'develop' });
  assert.strictEqual(await G.mainBranch(repo), 'develop');
  assert.strictEqual(await G.foreignCommits(repo, 'develop', t.branch), 0);
  // git non risponde (ramo sparito): la verifica non riuscita non vale «nessun commit estraneo»
  assert.strictEqual(await G.foreignCommits(repo, 'develop', 'maat/non-esiste'), null);
  assert.deepStrictEqual(await G.aheadOfBase(repo, 'develop'), { branch: 'develop', ahead: 0 });
  // un ramo scelto che non c'è più, o un nome strano: si torna all'automatico
  await S.saveSettings(repo, { baseBranch: 'non-esiste' });
  assert.strictEqual(await G.mainBranch(repo), 'main');
  await S.saveSettings(repo, { baseBranch: '--output=x' });
  assert.strictEqual(await G.mainBranch(repo), 'main');
});

test('pannello: una task parte senza domande dal ramo aperto nella cartella principale e si unisce lì (0.18.10)', async () => {
  const { root, repo } = repoWithDevelop();
  const claudeHome = path.join(root, 'claude-home'); fs.mkdirSync(claudeHome);
  process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;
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
    // nessuna domanda sul ramo: «Avvia» avvia, dal ramo principale del progetto (main: quello in testata)
    let asked = 0;
    const qp = f.vscode.window.showQuickPick;
    f.vscode.window.showQuickPick = async (items, o) => { asked++; return qp(items, o); };
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Percentuali', mode: 'free' } });
    assert.strictEqual(asked, 0, 'nessuna scelta del ramo alla partenza');
    const reg = async () => require('../lib/model').loadRegistry(repo);
    const t = (await reg()).tasks[0];
    assert.strictEqual(t.base, 'main');
    assert.strictEqual(sh(t.worktree, 'rev-parse', 'HEAD'), sh(repo, 'rev-parse', 'main'));
    assert.ok(f.posted.some(m => m.type === 'toast' && /Avviata «Percentuali», dal ramo «main»/.test(m.text)), 'l\'avviso dice da quale ramo');
    // develop come ramo principale del progetto (testata o scheda Git): le task nuove partono da lì
    await S.saveSettings(repo, { ...(await S.loadSettings(repo)), baseBranch: 'develop' });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Altra', mode: 'free' } });
    const t2 = (await reg()).tasks.find(x => x.title === 'Altra');
    assert.strictEqual(t2.base, 'develop');
    assert.strictEqual(sh(t2.worktree, 'rev-parse', 'HEAD'), sh(repo, 'rev-parse', 'develop'));
    assert.strictEqual(await A.taskBase(repo, await reg(), t2), 'develop');
    assert.strictEqual(asked, 0);
    f.vscode.window.showQuickPick = qp;
    await S.saveSettings(repo, { ...(await S.loadSettings(repo)), baseBranch: undefined });
    // il ramo scelto per il progetto sparisce: il modello lo dice (scheda Git), il ramo usato è main
    await S.saveSettings(repo, { ...(await S.loadSettings(repo)), baseBranch: 'rilascio' });
    await f.vscode._cmds['maatStudio.refresh']();
    const pj = () => f.posted.filter(m => m.type === 'model').pop().data.projects[0];
    assert.strictEqual(pj().sync.baseMissing, 'rilascio');
    assert.strictEqual(pj().base, 'main');
    await S.saveSettings(repo, { ...(await S.loadSettings(repo)), baseBranch: 'develop' });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(pj().sync.baseMissing, undefined);
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
  }
});
