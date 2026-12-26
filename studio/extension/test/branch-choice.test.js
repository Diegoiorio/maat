'use strict';
require('./lang-it');
// Il ramo di ogni specifica e il ramo del progetto (0.18.10): «Parte da … Cambia…» nella specifica, il ramo in testata
// cliccabile, «Nuovo ramo…» in entrambe le scelte. Il ramo nuovo nasce dal ramo principale; la cartella resta sul suo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('specifica: «Cambia…» sceglie il ramo di partenza, «Nuovo ramo…» lo crea; «Avvia» parte da lì senza domande', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-brc-')));
  const repo = path.join(root, 'negozio'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  sh(repo, 'branch', 'develop'); sh(repo, 'checkout', '-q', 'develop');
  fs.writeFileSync(path.join(repo, 'd.txt'), 'd\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'develop'); sh(repo, 'checkout', '-q', 'main');
  process.env.MAAT_STUDIO_CLAUDE_HOME = path.join(root, 'claude-home'); fs.mkdirSync(process.env.MAAT_STUDIO_CLAUDE_HOME);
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
  // la scelta nella lista: per ramo, o «Nuovo ramo…»
  let offered = [];
  f.vscode.window.showQuickPick = async items => { offered = await items; const want = answers.shift(); return offered.find(x => (want === 'NEW' ? x.create || x.label === '+ Nuovo ramo…' : x.b === want || x.label === want)); };
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'saveDraft', project: repo, tmp: 'n1', draft: { kind: 'free', free: 'Coupon una volta sola' } });
    const id = f.posted.find(m => m.type === 'draftSaved').id;
    const dir = S.draftWorkDir(repo, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'spec.md'), '# Coupon una volta sola\n\n- [ ] il secondo uso mostra un errore\n');
    S.writeJson(path.join(dir, 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    const draft = () => last(f).projects[0].drafts.find(d => d.id === id);
    assert.ok(!draft().startBase, 'di partenza: il ramo principale (main)');
    // «Cambia…»: develop
    answers.push('develop');
    await f.send({ type: 'action', action: 'draftBase', project: repo, arg: { id } });
    assert.ok(offered.some(x => x.create), 'c\'è «Nuovo ramo…»');
    assert.strictEqual(draft().startBase, 'develop');
    // «Nuovo ramo…»: un nome non valido non crea niente
    answers.push('NEW', 'nome con spazi');
    await f.send({ type: 'action', action: 'draftBase', project: repo, arg: { id } });
    assert.strictEqual(draft().startBase, 'develop', 'invariato');
    assert.ok(f.posted.some(m => m.type === 'toast' && /non è un nome valido/.test(m.text)));
    // un nome valido: creato da main, la cartella resta su main
    answers.push('NEW', 'feature/coupon');
    await f.send({ type: 'action', action: 'draftBase', project: repo, arg: { id } });
    assert.strictEqual(sh(repo, 'rev-parse', 'feature/coupon'), sh(repo, 'rev-parse', 'main'));
    assert.strictEqual(sh(repo, 'branch', '--show-current'), 'main', 'la cartella non cambia ramo');
    assert.strictEqual(draft().startBase, 'feature/coupon');
    // un nome che c'è già: non si ricrea
    answers.push('NEW', 'develop');
    await f.send({ type: 'action', action: 'draftBase', project: repo, arg: { id } });
    assert.strictEqual(draft().startBase, 'feature/coupon');
    assert.strictEqual(sh(repo, 'rev-parse', 'develop') !== sh(repo, 'rev-parse', 'main'), true, 'develop intatto');
    // di nuovo develop, poi «Avvia»: parte da develop senza altre domande
    answers.push('develop');
    await f.send({ type: 'action', action: 'draftBase', project: repo, arg: { id } });
    const n0 = answers.length;
    await f.send({ type: 'action', action: 'draftToTask', project: repo, arg: { id, depth: 'minimal', mode: 'free' } });
    assert.strictEqual(answers.length, n0);
    const t = (await require('../lib/model').loadRegistry(repo)).tasks[0];
    assert.strictEqual(t.base, 'develop');
    assert.strictEqual(sh(t.worktree, 'rev-parse', 'HEAD'), sh(repo, 'rev-parse', 'develop'));
    // testata: «Nuovo ramo…» anche per il ramo principale del progetto
    answers.push('+ Nuovo ramo…', 'rilascio');
    await f.send({ type: 'action', action: 'setBaseBranch', project: repo });
    assert.strictEqual((await S.loadSettings(repo)).baseBranch, 'rilascio');
    assert.strictEqual(sh(repo, 'rev-parse', 'rilascio'), sh(repo, 'rev-parse', 'main'));
    await refresh();
    assert.strictEqual(last(f).projects[0].base, 'rilascio');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
  }
});
