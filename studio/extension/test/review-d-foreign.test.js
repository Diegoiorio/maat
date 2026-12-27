'use strict';
require('./lang-it');
// MAAT-01, MAAT-02, MAAT-05 (0.19.4), con git vero e comandi di test veri; Claude è simulato (i terminali finti ricevono
// le richieste). Impianto copiato da auto-safety.test.js. Che cosa si controlla: la storia e i file di main, le righe del
// registro delle pubblicazioni su DEV, gli avvisi mostrati; mai solo che una funzione sia stata chiamata.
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

// again: un secondo avvio dell'estensione sullo stesso repository (come dopo «Reload Window»)
function setup(t, config = {}, again = null) {
  const root = again ? again.root : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-automerge-')));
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
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  let closed = false;
  const close = () => { if (closed) return; closed = true; try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } };
  t.after(close);
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  // il comando di DEV scrive che cosa ha pubblicato
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, refresh, status, cmd, pubs, task, wait, close };
}
async function start(E, { tests = 'node t.js', dev = true } = {}) {
  await S.saveSettings(E.repo, { ...(tests ? { testCommand: tests } : {}) });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
// stop: la scelta «Quando è fatta» data alla creazione (come lo Studio e la bozza)
async function newTask(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  if (stop) assert.strictEqual(t.stopAt, stop, 'la scelta arriva alla task creata');
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}


// il comando dei test esegue ogni file di checks/: ognuno esce con 1 se il suo controllo non torna
const RUNNER = "const fs=require('fs');let bad=0;for(const f of fs.readdirSync('checks').sort()){try{require('./checks/'+f);console.log('ok '+f)}catch(e){bad++;console.log('\\u2716 '+f)}}if(bad)process.exit(1);console.log(fs.readdirSync('checks').length+' passed');\n";
function base(E) {
  fs.writeFileSync(path.join(E.repo, 't.js'), RUNNER);
  fs.writeFileSync(path.join(E.repo, 'v.js'), 'module.exports = () => 1;\n');
  fs.mkdirSync(path.join(E.repo, 'checks'));
  fs.writeFileSync(path.join(E.repo, 'checks', 'base.js'), "if (require('../v.js')() !== 1) throw new Error('v');\n");
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'controlli');
}
const said = (E, re) => E.f.terminals.flatMap(x => x.sent).filter(x => re.test(x));

const G = require('../lib/git');
const A = require('../lib/actions');
const C = require('../lib/combine');
const fixReq = E => said(E, /I test di questa task sono rossi/);

// ---------- MAAT-01 ----------

// REVIEW D: «Unisci» riverifica i commit estranei solo per NUMERO. Accettato «1 commit estraneo» (quello di develop),
// mentre la conferma finale è aperta quel commit viene sostituito da un altro commit estraneo (di un altro ramo): stesso
// numero, la riverifica passa e in main entra un commit che non hai visto. CHANGELOG 0.19.4: «commits that arrive while
// you confirm are not merged silently».
test('REVIEW-D: commit estraneo sostituito con un altro mentre confermi «Unisci»: non deve entrare in main in silenzio', { timeout: 180000 }, async t => {
  const E = setup(t, { autoMerge: false });
  await start(E, { tests: null, dev: false });
  sh(E.repo, 'branch', 'develop');
  sh(E.repo, 'branch', 'altro');
  const T = await newTask(E, 'Estranea');
  const dev = path.join(E.root, 'dev');
  sh(E.repo, 'worktree', 'add', '-q', dev, 'develop');
  fs.writeFileSync(path.join(dev, 'visto.txt'), 'di develop\n'); sh(dev, 'add', '-A'); sh(dev, 'commit', '-q', '-m', 'develop');
  const alt = path.join(E.root, 'alt');
  sh(E.repo, 'worktree', 'add', '-q', alt, 'altro');
  fs.writeFileSync(path.join(alt, 'mai-visto.txt'), 'di altro\n'); sh(alt, 'add', '-A'); sh(alt, 'commit', '-q', '-m', 'altro');
  sh(T.worktree, 'add', '-A'); sh(T.worktree, 'commit', '-q', '-m', 'task');
  sh(T.worktree, 'merge', '-q', '--no-edit', 'develop');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'done', 'fatta');
  const head = sh(E.repo, 'rev-parse', 'main');
  E.answers.push({ b: 'main', label: 'main' }); // scelta del ramo
  E.answers.push({ match: /porterebbe in «main» anche 1 commit che non ha fatto lei/, reply: 'Unisci comunque' });
  E.answers.push({ match: /^Unire «Estranea» in main/, reply: () => {
    // mentre la conferma è aperta: il merge di develop è sostituito da quello di «altro» (stesso numero di estranei)
    sh(T.worktree, 'reset', '-q', '--hard', 'HEAD~1');
    sh(T.worktree, 'merge', '-q', '--no-edit', 'altro');
    return 'Unisci';
  } });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
  await E.wait(() => E.task(T.id).st === 'merged' || E.f.shown.some(s => /Non unisco «Estranea»/.test(String(s))), 'un esito');
  const files = sh(E.repo, 'ls-tree', '-r', '--name-only', 'main');
  assert.ok(sh(E.repo, 'rev-parse', 'main') === head || !files.includes('mai-visto.txt'),
    'in main è entrato un commit estraneo mai mostrato (mai-visto.txt); shown:\n' + E.f.shown.filter(s => /estrane|non ha fatto lei/.test(String(s))).join('\n'));
});
