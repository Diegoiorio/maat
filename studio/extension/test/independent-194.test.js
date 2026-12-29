'use strict';
require('./lang-it');
// Independent black-box acceptance tests for the 0.19.4 fixes (MAAT-01 .. MAAT-09), written from the requirements
// only, without looking at the fixes. They drive the extension through a fake VS Code with real temporary git
// repositories, real test commands (node scripts) and a fake DEV deploy command that appends to a file. Claude is
// simulated: the fake terminals receive the lines, and the task status files are written by the test.
// Transcript-level requirements (MAAT-07/08/09) are checked by writing Claude Code JSONL transcripts and reading them
// through lib/sessions.js + the model (the same reading the panel uses).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-indep-194-')));
if (!process.env.MAAT_STUDIO_CLAUDE_PROJECTS) process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT, 'projects');
fs.mkdirSync(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, { recursive: true });
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const SS = require('../lib/sessions');
const M = require('../lib/model');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const lastModel = f => { const m = f.posted.filter(x => x.type === 'model').pop(); return m && m.data; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------
// Harness: one extension instance on a temporary repository
// ---------------------------------------------------------------------------------------------------------------
let seq = 0;
function setup(t, config = {}, again = null) {
  const root = again ? again.root : fs.realpathSync(fs.mkdtempSync(path.join(ROOT, 'r' + (++seq) + '-')));
  const repo = path.join(root, 'shop');
  if (!again) {
    fs.mkdirSync(repo);
    sh(root, 'init', '-q', '-b', 'main', repo);
    sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
    fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
    sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'start');
  }
  const answers = [];
  const f = fakeVscode(repo, answers);
  // record whether a dialog was modal (helpers.js records only the message)
  const modals = [];
  const w = f.vscode.window;
  for (const k of ['showWarningMessage', 'showInformationMessage']) {
    const orig = w[k];
    w[k] = (msg, o, ...rest) => { if (o && typeof o === 'object' && o.modal) modals.push(msg); return orig(msg, o, ...rest); };
  }
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true }, config);
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : origLoad.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  let closed = false;
  const close = () => { if (closed) return; closed = true; try { ext.deactivate(); } catch { /* fake */ } for (const s of subs) { try { s.dispose(); } catch { /* fake */ } } Module._load = origLoad; for (const x of f.terminals) try { x.dispose(); } catch { /* closed */ } };
  t.after(close);
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const log = path.join(root, 'published.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], (process.env.MAAT_DEPLOY_ENV || 'unknown') + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => { const m = lastModel(f); return m && m.projects[0].tasks.find(x => x.id === id); };
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  // the condition must hold for the whole period (refreshing, so that the automatic flow has every chance to act)
  const stays = async (ok, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { assert.ok(ok(), what); await sleep(100); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, modals, refresh, status, cmd, log, pubs, task, wait, stays, close };
}
async function start(E, { tests = 'node t.js', dev = true, settings = null } = {}) {
  await S.saveSettings(E.repo, settings || { ...(tests ? { testCommand: tests } : {}) });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
async function newTask(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = lastModel(E.f).projects[0].tasks.find(x => x.title === title);
  assert.ok(t && t.worktree, 'task created with its worktree');
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}
const sentAll = E => E.f.terminals.flatMap(x => x.sent);
// the fix round request sent to Claude (Italian UI): any line mentioning red tests
const fixRounds = E => sentAll(E).filter(x => /test/i.test(x) && /ross|fail|fallis/i.test(x));
// a test runner: every file in checks/ is a named check; a throwing check prints «✖ <name>» and the run exits 1
// (0.19.5) with the error message indented below, as real runners print it: a red check with no details at all has
// nothing to compare with the base, and since 0.19.5 it is never taken as pre-existing (MAAT-01, maat01-195.test.js)
const RUNNER = "const fs=require('fs');let bad=0;for(const f of fs.readdirSync('checks').sort()){try{require('./checks/'+f);console.log('ok '+f)}catch(e){bad++;console.log('\\u2716 '+f+'\\n  '+e.message)}}if(bad)process.exit(1);console.log(fs.readdirSync('checks').length+' passed');\n";
function baseChecks(E, extra = {}) {
  fs.writeFileSync(path.join(E.repo, 't.js'), RUNNER);
  fs.writeFileSync(path.join(E.repo, 'v.js'), 'module.exports = () => 1;\n');
  fs.mkdirSync(path.join(E.repo, 'checks'), { recursive: true });
  fs.writeFileSync(path.join(E.repo, 'checks', 'base.js'), "if (require('../v.js')() !== 1) throw new Error('v');\n");
  for (const [k, v] of Object.entries(extra)) { fs.mkdirSync(path.dirname(path.join(E.repo, k)), { recursive: true }); fs.writeFileSync(path.join(E.repo, k), v); }
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'checks');
}
// the test command run on the main folder: true = green
const mainGreen = E => spawnSync('node', ['t.js'], { cwd: E.repo, encoding: 'utf8' }).status === 0;
const events = async (E, type) => (await S.readEvents(E.repo)).filter(e => !type || e.type === type);
// simulate a Claude fix round that changes nothing: the task goes back to work and is done again
async function unchangedRound(E, A) {
  E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
}
// worktrees listed by git that are neither the main folder nor a task worktree known to the model
function orphanWorktrees(E) {
  const out = sh(E.repo, 'worktree', 'list', '--porcelain');
  const listed = out.split('\n').filter(l => l.startsWith('worktree ')).map(l => safeReal(l.slice(9)));
  const m = lastModel(E.f);
  const known = new Set([safeReal(E.repo), ...m.projects[0].tasks.map(x => x.worktree).filter(Boolean).map(safeReal)]);
  return { orphans: listed.filter(p => !known.has(p)), prunable: out.split('\n').filter(l => l.startsWith('prunable')) };
}
function safeReal(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }

// ---------------------------------------------------------------------------------------------------------------
// MAAT-01 — automatic merge/deploy must never happen with red tests caused by the task
// ---------------------------------------------------------------------------------------------------------------
test('MAAT-01 base green, task regression, fix round leaves code unchanged: no automatic merge, no DEV, main stays green', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  baseChecks(E);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const A = await newTask(E, 'Regress');
  fs.writeFileSync(path.join(A.worktree, 'v.js'), 'module.exports = () => 2;\n'); // breaks checks/base.js only in the task
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => fixRounds(E).length >= 1, 'a fix round is sent to Claude');
  await unchangedRound(E, A);
  await E.stays(() => E.task(A.id).st !== 'merged' && E.pubs().length === 0 && sh(E.repo, 'rev-parse', 'main') === head0, 8000, 'never merged nor deployed');
  // and after more unchanged rounds, still nothing
  await unchangedRound(E, A);
  await E.stays(() => E.task(A.id).st !== 'merged' && E.pubs().length === 0, 6000, 'still not merged after another unchanged round');
  assert.ok(mainGreen(E), 'main tests stay green');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head0, 'main untouched');
  assert.ok(!(await events(E, 'automerge')).some(e => /unit/i.test(e.text || '')), 'no automerge event claiming a merge');
});

test('MAAT-01 base already red on X, task with only the same failure X: proceeds to merge and DEV automatically', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  baseChecks(E, { 'checks/x.js': "throw new Error('pre-existing');\n" });
  assert.ok(!mainGreen(E), 'precondition: base red');
  await start(E);
  const A = await newTask(E, 'Same red');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'merged automatically: X fails on the base too');
  await E.wait(() => E.pubs().length === 1, 'DEV deployed automatically');
  assert.deepStrictEqual(E.pubs(), ['dev']);
  assert.ok(fs.existsSync(path.join(E.repo, 'same-red.txt')));
  assert.strictEqual(E.modals.length, 0, 'no modal confirmation: ' + E.modals.join(' | '));
});

test('MAAT-01 base red on X, task adds a new failure Y: no automatic merge, no DEV', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  baseChecks(E, { 'checks/x.js': "throw new Error('pre-existing');\n" });
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const A = await newTask(E, 'New red');
  fs.writeFileSync(path.join(A.worktree, 'checks', 'y.js'), "throw new Error('introduced');\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  // either a fix round or a stop: wait until the tests ran on the task
  await E.wait(() => fixRounds(E).length >= 1 || (E.task(A.id).lastTest && E.task(A.id).testState === 'fresh'), 'tests ran');
  if (fixRounds(E).length) await unchangedRound(E, A);
  await E.stays(() => E.task(A.id).st !== 'merged' && E.pubs().length === 0 && sh(E.repo, 'rev-parse', 'main') === head0, 10000, 'Y is new: never merged automatically');
  assert.ok(!fs.existsSync(path.join(E.repo, 'checks', 'y.js')));
});

test('MAAT-01 undeterminable attribution (failing output without test names): never merged automatically, never shown as pre-existing', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  // the base is red too, but neither run names a test: the comparison cannot tell which failures are whose
  fs.writeFileSync(path.join(E.repo, 't.js'), "console.log('something went wrong'); process.exit(1);\n");
  sh(E.repo, 'commit', '-q', '-am', 'nameless red');
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const A = await newTask(E, 'Nameless');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => fixRounds(E).length >= 1 || (E.task(A.id).lastTest && E.task(A.id).testState === 'fresh'), 'tests ran');
  if (fixRounds(E).length) await unchangedRound(E, A);
  await E.stays(() => E.task(A.id).st !== 'merged' && E.pubs().length === 0 && sh(E.repo, 'rev-parse', 'main') === head0, 10000, 'never merged automatically');
  const PRE = /già present|preesistent|pre-existing|already (present|failing|red)|non (è|sono) (della|per la|dovut\w* alla) task|non per la task/i;
  const ev = (await events(E)).filter(e => e.task === A.id).map(e => e.text || '');
  assert.ok(!ev.some(x => PRE.test(x)), 'no event presents the failures as pre-existing: ' + ev.join(' | '));
  assert.ok(!E.f.shown.some(s => PRE.test(String(s))), 'no message presents them as pre-existing: ' + E.f.shown.join(' | '));
  const tk = E.task(A.id);
  assert.ok(!PRE.test(JSON.stringify({ v: tk.testVerdict, n: tk.now, l: tk.lastTest && tk.lastTest.note })), 'the panel does not call them pre-existing');
});

test('MAAT-01 tests fixed by an automatic round: merge and DEV continue with no extra confirmation', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  baseChecks(E);
  await start(E);
  const A = await newTask(E, 'Fixed');
  fs.writeFileSync(path.join(A.worktree, 'v.js'), 'module.exports = () => 2;\n');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => fixRounds(E).length >= 1, 'fix round sent');
  // Claude fixes the code and finishes
  fs.writeFileSync(path.join(A.worktree, 'v.js'), 'module.exports = () => 1;\n');
  E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'merged automatically after the fix');
  await E.wait(() => E.pubs().length === 1, 'DEV deployed automatically');
  assert.deepStrictEqual(E.pubs(), ['dev']);
  assert.strictEqual(E.modals.length, 0, 'no modal: ' + E.modals.join(' | '));
  assert.ok(!E.f.buttons.some(b => /Fixed/.test(b.msg) && b.items.some(i => /Unisci|Merge/i.test(i))), 'no merge confirmation requested');
  assert.ok(mainGreen(E));
});

// ---------------------------------------------------------------------------------------------------------------
// MAAT-02 — combination of tasks, moving target, temporary worktrees, local files
// ---------------------------------------------------------------------------------------------------------------
test('MAAT-02 two tasks green alone but incompatible together: main never red, DEV not deployed for the combination; no orphan worktrees; local files kept', { timeout: 300000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  baseChecks(E, { '.gitignore': 'secret.local\n' });
  // local files in the main folder that must survive: untracked and ignored
  fs.writeFileSync(path.join(E.repo, 'notes-untracked.txt'), 'mine\n');
  fs.writeFileSync(path.join(E.repo, 'secret.local'), 'k=1\n');
  await start(E);
  const A = await newTask(E, 'Rename');
  const B = await newTask(E, 'Uses old');
  // A: v.js now exports an object (and A updates the base check); B: a new check that uses the old function form
  fs.writeFileSync(path.join(A.worktree, 'v.js'), 'module.exports = { value: () => 1 };\n');
  fs.writeFileSync(path.join(A.worktree, 'checks', 'base.js'), "if (require('../v.js').value() !== 1) throw new Error('v');\n");
  fs.writeFileSync(path.join(B.worktree, 'checks', 'old.js'), "if (require('../v.js')() !== 1) throw new Error('old');\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A merged');
  await E.wait(() => E.pubs().length === 1, 'DEV for A');
  const headA = sh(E.repo, 'rev-parse', 'main');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(B.id).testState === 'fresh' || fixRounds(E).length >= 1, 'B tested');
  await E.stays(() => mainGreen(E) && E.pubs().length === 1 && E.task(B.id).st !== 'merged', 10000, 'main never red, no DEV for the failing combination');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), headA);
  const w = orphanWorktrees(E);
  assert.deepStrictEqual(w.orphans, [], 'no orphan temporary worktrees: ' + w.orphans.join(', '));
  assert.deepStrictEqual(w.prunable, [], 'no prunable worktrees');
  assert.strictEqual(fs.readFileSync(path.join(E.repo, 'notes-untracked.txt'), 'utf8'), 'mine\n', 'untracked local file kept');
  assert.strictEqual(fs.readFileSync(path.join(E.repo, 'secret.local'), 'utf8'), 'k=1\n', 'ignored local file kept');
});

test('MAAT-02 compatible combination: both merge automatically and DEV deploys; no orphan worktrees; local files kept', { timeout: 300000 }, async t => {
  const E = setup(t);
  baseChecks(E, { '.gitignore': 'secret.local\n' });
  fs.writeFileSync(path.join(E.repo, 'notes-untracked.txt'), 'mine\n');
  fs.writeFileSync(path.join(E.repo, 'secret.local'), 'k=1\n');
  await start(E);
  const A = await newTask(E, 'First');
  const B = await newTask(E, 'Second');
  fs.writeFileSync(path.join(B.worktree, 'checks', 'second.js'), "if (require('../v.js')() !== 1) throw new Error('s');\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A merged');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(B.id).st === 'merged', 'B merged (compatible)');
  await E.wait(() => E.pubs().length === 2, 'DEV for both');
  assert.ok(mainGreen(E));
  await sleep(500); await E.refresh();
  const w = orphanWorktrees(E);
  assert.deepStrictEqual(w.orphans, [], 'no orphan temporary worktrees: ' + w.orphans.join(', '));
  assert.deepStrictEqual(w.prunable, [], 'no prunable worktrees');
  assert.strictEqual(fs.readFileSync(path.join(E.repo, 'notes-untracked.txt'), 'utf8'), 'mine\n');
  assert.strictEqual(fs.readFileSync(path.join(E.repo, 'secret.local'), 'utf8'), 'k=1\n');
  assert.strictEqual(E.modals.length, 0);
});

test('MAAT-02 target branch moving during the validation invalidates the evidence: main never becomes red', { timeout: 300000 }, async t => {
  const E = setup(t);
  const flag = path.join(E.root, 'moved.flag');
  // the runner: when it runs on a tree containing both tasks' code (the combined validation) outside the main folder,
  // it moves main once with a commit that is compatible with main but not with task B
  const mover = `{const cp=require('child_process'),fs=require('fs'),path=require('path');const REPO=${JSON.stringify(E.repo)},FLAG=${JSON.stringify(flag)};
if(fs.existsSync('first.txt')&&fs.existsSync('checks/second.js')&&fs.realpathSync(process.cwd())!==REPO&&!fs.existsSync(FLAG)){fs.writeFileSync(FLAG,process.cwd());
fs.writeFileSync(path.join(REPO,'v.js'),'module.exports = () => 2;\\n');fs.writeFileSync(path.join(REPO,'checks','base.js'),"if (require('../v.js')() !== 2) throw new Error('v');\\n");
cp.execFileSync('git',['-C',REPO,'commit','-q','-am','moved by someone else']);}}
`;
  baseChecks(E);
  fs.writeFileSync(path.join(E.repo, 't.js'), mover + RUNNER);
  sh(E.repo, 'commit', '-q', '-am', 'runner');
  await start(E);
  const A = await newTask(E, 'First');
  const B = await newTask(E, 'Second');
  fs.writeFileSync(path.join(B.worktree, 'checks', 'second.js'), "if (require('../v.js')() !== 1) throw new Error('s');\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A merged');
  const pubsA = E.pubs().length;
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => fs.existsSync(flag), 'the target moved during the combined validation');
  await E.stays(() => mainGreen(E), 15000, 'main never becomes red');
  assert.ok(E.pubs().length === pubsA || mainGreen(E), 'DEV never deploys a red combination');
  if (E.task(B.id).st === 'merged') assert.ok(mainGreen(E), 'if merged, it was re-validated on the moved target');
});

// ---------------------------------------------------------------------------------------------------------------
// MAAT-03 — automatic resume after a restart when the checkpoint cannot be created
// ---------------------------------------------------------------------------------------------------------------
async function resumeScenario(t, { failures, extraAction } = {}) {
  process.env.MAAT_STUDIO_RESUME_DELAY_MS = '50';
  t.after(() => { delete process.env.MAAT_STUDIO_RESUME_DELAY_MS; });
  const E = setup(t);
  await start(E, { dev: false });
  const A = await newTask(E, 'Working');
  E.status(A.worktree, { step: 'code', state: 'running' });
  await E.refresh();
  const sid = E.task(A.id).sessionId;
  assert.ok(sid, 'session known');
  // VS Code restarts with the task working
  E.close();
  const CP = require('../lib/checkpoints');
  const orig = CP.create;
  let calls = 0;
  if (failures !== undefined) {
    CP.create = async (...a) => { calls++; if (failures === Infinity || calls <= failures) throw new Error('disk unavailable (simulated)'); return orig(...a); };
    t.after(() => { CP.create = orig; });
  }
  const R = setup(t, { autoResume: true }, E);
  await R.f.vscode._cmds['maatStudio.open']();
  await R.f.send({ type: 'ready' });
  if (extraAction) await extraAction(R, A);
  return { E, R, A, sid, calls: () => calls };
}
const taskTerms = (R, id) => R.f.terminals.filter(x => x.creationOptions && x.creationOptions.env && x.creationOptions.env.MAAT_STUDIO_TASK === id && !x.exitStatus);
const CONTINUE = /continua da dove|continue where/i;
const continued = (R, id) => taskTerms(R, id).some(x => (x.creationOptions.shellArgs || []).some(a => CONTINUE.test(String(a))) || x.sent.some(s => CONTINUE.test(s)));

test('MAAT-03 persistent checkpoint failure on automatic resume: no automatic «continue», no modal, an explanation is shown', { timeout: 180000 }, async t => {
  const { R, A } = await resumeScenario(t, { failures: Infinity });
  // give the automatic resume (and any retries) time to act
  for (let i = 0; i < 60; i++) { await sleep(100); await R.refresh(); }
  assert.ok(!continued(R, A.id), 'no automatic continue instruction sent to the agent');
  assert.strictEqual(R.modals.length, 0, 'no modal dialog: ' + R.modals.join(' | '));
  const EXPL = /punto di ripristino|checkpoint|restore point/i;
  const explained = R.f.shown.some(s => EXPL.test(String(s))) || R.f.posted.some(m => m.type === 'toast' && EXPL.test(String(m.text)))
    || EXPL.test(JSON.stringify(R.task(A.id) || {}));
  assert.ok(explained, 'an explanation is shown (warning, toast or task state)');
  assert.ok(taskTerms(R, A.id).length <= 1, 'never two sessions for the same task');
});

test('MAAT-03 transient checkpoint failure that recovers: resume proceeds automatically, one session only', { timeout: 180000 }, async t => {
  const { R, A, sid, calls } = await resumeScenario(t, { failures: 1 });
  await R.wait(() => continued(R, A.id), 'resumed and told to continue');
  assert.ok(calls() >= 1, 'the failure was really hit');
  const term = taskTerms(R, A.id)[0];
  assert.ok((term.creationOptions.shellArgs || []).includes(sid), 'the same conversation is resumed');
  await sleep(500); await R.refresh();
  assert.strictEqual(taskTerms(R, A.id).length, 1, 'one session only');
  assert.strictEqual(R.modals.length, 0, 'no modal');
});

test('MAAT-03 normal automatic resume: proceeds with «continue»; a manual resume meanwhile never opens a second session', { timeout: 180000 }, async t => {
  const { R, A } = await resumeScenario(t, { extraAction: async (R2, A2) => { await R2.f.send({ type: 'action', action: 'resume', project: R2.repo, id: A2.id }).catch(() => {}); } });
  await R.wait(() => continued(R, A.id) || taskTerms(R, A.id).length >= 1, 'a session is open');
  for (let i = 0; i < 20; i++) { await sleep(100); await R.refresh(); }
  await R.f.send({ type: 'action', action: 'resume', project: R.repo, id: A.id }).catch(() => {});
  await sleep(300); await R.refresh();
  assert.strictEqual(taskTerms(R, A.id).length, 1, 'never two sessions for the same task');
  assert.strictEqual(R.modals.length, 0);
});

test('MAAT-03 normal automatic resume alone: the working session is resumed with «continue»', { timeout: 180000 }, async t => {
  const { R, A } = await resumeScenario(t, {});
  await R.wait(() => continued(R, A.id), 'resumed and told to continue');
  assert.strictEqual(taskTerms(R, A.id).length, 1);
  assert.strictEqual(R.modals.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// MAAT-04 — «Skip tests» on a done task with red tests
// ---------------------------------------------------------------------------------------------------------------
async function redDone(E, title, stop) {
  const A = await newTask(E, title, stop);
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 broken case'); process.exit(1);\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).testState === 'fresh' && E.task(A.id).lastTest && !E.task(A.id).lastTest.ok, 'red tests recorded');
  await sleep(300); await E.refresh();
  assert.strictEqual(E.task(A.id).st, 'done', 'red: not merged before the choice');
  return A;
}
const PASSED = /test (verdi|passati|superati|ok)|tests? (passed|green)|\bpassano\b/i;

test('MAAT-04 skip tests with auto-advance on: proceeds to merge and DEV; the skip is not shown as passed tests', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  await start(E);
  const A = await redDone(E, 'Skipped');
  await E.f.send({ type: 'action', action: 'skipTests', project: E.repo, id: A.id });
  await E.wait(() => E.task(A.id).st === 'merged', 'merged after the skip');
  await E.wait(() => E.pubs().length === 1, 'DEV deployed');
  assert.deepStrictEqual(E.pubs(), ['dev']);
  const tk = E.task(A.id);
  assert.ok(!(tk.lastTest && tk.lastTest.ok), 'the last test run is not presented as passed');
  const ev = (await events(E)).filter(e => e.task === A.id && /automerge|deploy|tests/.test(e.type)).map(e => e.text || '');
  assert.ok(!ev.some(x => PASSED.test(x)), 'no event claims passed tests: ' + ev.join(' | '));
  assert.ok(!E.f.posted.some(m => m.type === 'toast' && /Skipped/.test(m.text) && PASSED.test(m.text)), 'no toast claims passed tests');
});

test('MAAT-04 skip tests with stop-before-merge: the task stays done', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  await start(E);
  const A = await redDone(E, 'Stops', 'done');
  await E.f.send({ type: 'action', action: 'skipTests', project: E.repo, id: A.id });
  await E.stays(() => E.task(A.id).st === 'done' && E.pubs().length === 0, 6000, 'stays done, no DEV');
});

test('MAAT-04 skip tests with the autoMerge setting off: no merge', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false, autoMerge: false });
  await start(E);
  const A = await redDone(E, 'No auto');
  await E.f.send({ type: 'action', action: 'skipTests', project: E.repo, id: A.id });
  await E.stays(() => E.task(A.id).st === 'done' && E.pubs().length === 0, 6000, 'no merge with autoMerge off');
});

// ---------------------------------------------------------------------------------------------------------------
// MAAT-05 — the foreign-commit check failing is never «none»
// ---------------------------------------------------------------------------------------------------------------
test('MAAT-05 foreign-commit check fails transiently: no merge while failing; when it succeeds the merge stays automatic', { timeout: 180000 }, async t => {
  process.env.MAAT_STUDIO_VERIFY_RETRY_MS = '30';
  const G = require('../lib/git');
  const orig = G.foreignCommits;
  let calls = 0, mergedDuringFailure = false;
  let E;
  G.foreignCommits = async (...a) => {
    calls++;
    if (calls <= 2) { if (E && E.task && E._A && E.task(E._A.id) && E.task(E._A.id).st === 'merged') mergedDuringFailure = true; return null; }
    return orig(...a);
  };
  t.after(() => { G.foreignCommits = orig; delete process.env.MAAT_STUDIO_VERIFY_RETRY_MS; });
  E = setup(t);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const A = await newTask(E, 'Verify');
  E._A = A;
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'merged automatically once the check succeeds');
  assert.ok(calls >= 3, 'the failing check was retried (calls: ' + calls + ')');
  assert.ok(!mergedDuringFailure, 'not merged while the check was failing');
  assert.notStrictEqual(sh(E.repo, 'rev-parse', 'main'), head0);
  await E.wait(() => E.pubs().length === 1, 'DEV deployed');
  assert.strictEqual(E.modals.length, 0);
});

test('MAAT-05 foreign-commit check throwing: never treated as «none», no automatic merge', { timeout: 180000 }, async t => {
  process.env.MAAT_STUDIO_VERIFY_RETRY_MS = '30';
  const G = require('../lib/git');
  const orig = G.foreignCommits;
  G.foreignCommits = async () => { throw new Error('git: fatal: unable to read (simulated)'); };
  t.after(() => { G.foreignCommits = orig; delete process.env.MAAT_STUDIO_VERIFY_RETRY_MS; });
  const E = setup(t);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const A = await newTask(E, 'Throws');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).testState === 'fresh', 'tests ran');
  await E.stays(() => E.task(A.id).st !== 'merged' && sh(E.repo, 'rev-parse', 'main') === head0 && E.pubs().length === 0, 6000, 'no merge while the check cannot be done');
  assert.ok(!E.f.shown.some(s => /nessun commit estraneo|no foreign commits/i.test(String(s))), 'never reported as «none»');
});

// ---------------------------------------------------------------------------------------------------------------
// MAAT-06 — DEV deploy command detection and compatibility of old configurations
// ---------------------------------------------------------------------------------------------------------------
test('MAAT-06 generic "deploy": "npx vercel --prod --yes" is not proposed as a verified DEV command (detection and setup model)', { timeout: 120000 }, async t => {
  const DD = require('../lib/deploy-detect');
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, 'package.json'), JSON.stringify({ name: 'x', scripts: { deploy: 'npx vercel --prod --yes' } }));
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'pkg');
  const g = DD.detect(E.repo);
  const verifiedDev = (g.dev || []).filter(x => !x.ambiguous && /deploy|vercel/.test(x.cmd));
  assert.deepStrictEqual(verifiedDev, [], 'not a verified DEV proposal: ' + JSON.stringify(g.dev));
  await start(E, { dev: false });
  const guess = (lastModel(E.f).projects[0].deployGuess || {}).dev || [];
  assert.ok(!guess.some(x => !x.ambiguous && /deploy|vercel/.test(x.cmd)), 'the setup does not offer it as a verified DEV command: ' + JSON.stringify(guess));
  // ambiguous proposals in the setup are marked as such
  for (const x of guess) if (/^(npm run|pnpm run|yarn) deploy$/.test(x.cmd)) assert.strictEqual(x.ambiguous, true, 'marked ambiguous in the setup');
});

test('MAAT-06 an ambiguous command is marked as such in the setup', { timeout: 120000 }, async t => {
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, 'package.json'), JSON.stringify({ name: 'x', scripts: { release: 'node publish.js' } }));
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'pkg');
  await start(E, { dev: false });
  const guess = (lastModel(E.f).projects[0].deployGuess || {}).dev || [];
  const rel = guess.filter(x => /release/.test(x.cmd));
  assert.ok(rel.every(x => x.ambiguous === true), 'generic name ⇒ marked ambiguous: ' + JSON.stringify(guess));
});

test('MAAT-06 (extra) a "deploy:staging" script whose content publishes to production is not a verified DEV proposal', { timeout: 60000 }, async () => {
  const DD = require('../lib/deploy-detect');
  const dir = fs.mkdtempSync(path.join(ROOT, 'dd-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { 'deploy:staging': 'npx vercel --prod --yes' } }));
  const g = DD.detect(dir);
  assert.ok(!(g.dev || []).some(x => !x.ambiguous && /deploy:staging/.test(x.cmd)), 'content says --prod: not a verified DEV command: ' + JSON.stringify(g.dev));
});

test('MAAT-06 config saved by an older version (deploy.dev only, generic name): DEV still deploys automatically after a merge, no new confirmation; production never automatic', { timeout: 240000 }, async t => {
  const E = setup(t);
  // the project's generic deploy script is the fake deploy command; prod is configured too but must never run
  fs.writeFileSync(path.join(E.repo, 'package.json'), JSON.stringify({ name: 'x', scripts: { deploy: E.cmd } }));
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'pkg');
  await start(E, { dev: false, settings: { testCommand: 'node t.js', deploy: { dev: 'npm run deploy', prod: E.cmd } } });
  const A = await newTask(E, 'Legacy');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'merged automatically');
  await E.wait(() => E.pubs().length >= 1, 'DEV deployed automatically with the old configuration');
  await sleep(1500); await E.refresh();
  assert.deepStrictEqual(E.pubs(), ['dev'], 'only DEV, production never automatic');
  assert.strictEqual(E.modals.length, 0, 'no modal confirmation: ' + E.modals.join(' | '));
  assert.ok(!E.f.buttons.some(b => /pubblic|deploy|DEV/i.test(b.msg) && b.items.length), 'no confirmation buttons for the deploy: ' + JSON.stringify(E.f.buttons));
});

// ---------------------------------------------------------------------------------------------------------------
// MAAT-07/08/09 — background commands in Claude Code transcripts
// ---------------------------------------------------------------------------------------------------------------
let tn = 0;
function readTranscript(lines) {
  const cwd = path.join(ROOT, 'tr' + (++tn));
  const dir = path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sess' + tn + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  SS._reset();
  return SS.read(cwd);
}
const ago = s => new Date(Date.now() - s * 1000).toISOString();
let mid = 0;
const asst = (s, content, stop = 'tool_use') => ({ type: 'assistant', timestamp: ago(s), uuid: 'a' + (++mid), message: { id: 'msg' + mid, role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop } });
const usr = (s, content) => ({ type: 'user', timestamp: ago(s), uuid: 'u' + (++mid), message: { role: 'user', content } });
const bgStart = (s, toolId, bgId, desc = 'Full test suite') => [
  asst(s, [{ type: 'tool_use', id: toolId, name: 'Bash', input: { command: 'npm test', description: desc, run_in_background: true } }]),
  usr(s - 1, [{ type: 'tool_result', tool_use_id: toolId, content: `Command running in background with ID: ${bgId}. Output is being written to: /tmp/out-${bgId}` }]),
];
const note = (s, id, st) => usr(s, `<task-notification>\n<task-id>${id}</task-id>\n<status>${st}</status>\n<summary>Background command "Full test suite" ${st}</summary>\n</task-notification>`);
const attachNote = (s, id, st) => ({ type: 'attachment', timestamp: ago(s), uuid: 'x' + (++mid), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: `<task-notification>\n<task-id>${id}</task-id>\n<status>${st}</status>\n<summary>Background command "Full test suite" ${st}</summary>\n</task-notification>` } });
const working = L => { const t = { st: 'run', alive: true, todo: [], status: {}, live: L, activity: null }; M._liveExtras(t); t.view = M.viewOf(t); return t; };

test('MAAT-07 TaskStop whose tool_result has is_error:true: the background command is still running', () => {
  const L = readTranscript([
    ...bgStart(300, 'tb1', 'bg1'),
    asst(200, [{ type: 'tool_use', id: 'stop1', name: 'TaskStop', input: { task_id: 'bg1' } }]),
    usr(199, [{ type: 'tool_result', tool_use_id: 'stop1', is_error: true, content: 'Error: could not stop task bg1' }]),
  ]);
  assert.strictEqual(L.bg.length, 1, 'failed stop: still running');
});

test('MAAT-07 KillShell whose tool_result has is_error:true: the background command is still running', () => {
  const L = readTranscript([
    ...bgStart(300, 'tb2', 'bg2'),
    asst(200, [{ type: 'tool_use', id: 'kill2', name: 'KillShell', input: { shell_id: 'bg2' } }]),
    usr(199, [{ type: 'tool_result', tool_use_id: 'kill2', is_error: true, content: '<tool_use_error>Shell bg2 not killed</tool_use_error>' }]),
  ]);
  assert.strictEqual(L.bg.length, 1, 'failed kill: still running');
});

test('MAAT-07 TaskStop / KillShell with a successful result: the command is removed', () => {
  let L = readTranscript([
    ...bgStart(300, 'tb3', 'bg3'),
    asst(200, [{ type: 'tool_use', id: 'stop3', name: 'TaskStop', input: { task_id: 'bg3' } }]),
    usr(199, [{ type: 'tool_result', tool_use_id: 'stop3', content: '{"message":"Successfully stopped task: bg3"}' }]),
  ]);
  assert.strictEqual(L.bg.length, 0, 'stopped: removed');
  L = readTranscript([
    ...bgStart(300, 'tb4', 'bg4'),
    asst(200, [{ type: 'tool_use', id: 'kill4', name: 'KillShell', input: { shell_id: 'bg4' } }]),
    usr(199, [{ type: 'tool_result', tool_use_id: 'kill4', content: 'Successfully killed shell: bg4' }]),
  ]);
  assert.strictEqual(L.bg.length, 0, 'killed: removed');
});

for (const min of [30, 60, 120]) {
  test(`MAAT-08 background command started ${min} min ago, no completion notice, conversation quiet: not shown as finished / waiting for you`, () => {
    const s = min * 60;
    const L = readTranscript([...bgStart(s, 'tq' + min, 'q' + min), asst(s - 10, [{ type: 'text', text: 'Waiting for the suite.' }], 'end_turn')]);
    assert.strictEqual(L.bg.length, 1, 'still listed: no completion notice');
    const t = working(L);
    const uncertain = /background|in corso|incert|non (è|so) (certo|sicuro)|forse|uncertain|unknown/i.test(String(t.now || ''));
    assert.ok(t.bgWait || uncertain, `state must be still working or explicitly uncertain (view=${t.view}, now=${JSON.stringify(t.now)}, waitsYou=${JSON.stringify(t.waitsYou)})`);
    if (t.view === 'wait') assert.ok(uncertain, `«waiting for you» only with an explicit mention of the uncertain command (now=${JSON.stringify(t.now)})`);
  });
}

test('MAAT-08 with a completion notice the command is removed (and the end of turn is yours)', () => {
  const L = readTranscript([...bgStart(3600, 'tc1', 'c1'), note(1900, 'c1', 'completed'), asst(1800, [{ type: 'text', text: 'Done.' }], 'end_turn')]);
  assert.strictEqual(L.bg.length, 0);
  const t = working(L);
  assert.strictEqual(t.bgWait, null);
});

test('MAAT-08 a real question at the end of the turn reaches the panel even with background commands listed (recent and old)', () => {
  for (const s of [180, 3600]) {
    const L = readTranscript([...bgStart(s, 'tk' + s, 'k' + s), asst(60, [{ type: 'text', text: 'Two options.\n\nDo you want me to apply the first one?' }], 'end_turn')]);
    assert.strictEqual(L.bg.length, 1);
    const t = working(L);
    assert.match(String(t.waitsYou || (t.ask && t.ask.text) || ''), /apply the first one\?/, 'the question reaches the panel (bg started ' + s + ' s ago)');
    assert.strictEqual(t.view, 'wait');
  }
});

test('MAAT-09 <task-notification> with status running does not remove the command; completed does', () => {
  const base = bgStart(600, 'tr1', 'r1');
  let L = readTranscript([...base, note(500, 'r1', 'running')]);
  assert.strictEqual(L.bg.length, 1, 'status running (synthetic): still running');
  L = readTranscript([...base, note(500, 'r1', 'running'), note(400, 'r1', 'completed')]);
  assert.strictEqual(L.bg.length, 0, 'completed: removed');
});

test('MAAT-09 attachment form: running keeps the command, completed removes it', () => {
  const base = bgStart(600, 'ta1', 'a1');
  let L = readTranscript([...base, attachNote(500, 'a1', 'running')]);
  assert.strictEqual(L.bg.length, 1, 'attachment with status running: still running');
  L = readTranscript([...base, attachNote(500, 'a1', 'completed')]);
  assert.strictEqual(L.bg.length, 0, 'attachment with status completed: removed');
});

test('MAAT-09 duplicate completion notices are deduplicated; notices for different ids are isolated', () => {
  const base = [...bgStart(900, 'td1', 'd1', 'Suite one'), ...bgStart(800, 'td2', 'd2', 'Suite two')];
  let L = readTranscript([...base, attachNote(700, 'd1', 'completed'), note(699, 'd1', 'completed')]);
  assert.strictEqual(L.bg.length, 1, 'only d1 removed');
  assert.strictEqual(L.bg[0].text, 'Suite two', 'd2 still running');
  assert.strictEqual(L.feed.filter(x => x.kind === 'note').length, 1, 'one diary line for the duplicated notice');
  // a running notice for d2 must not remove d2, nor resurrect d1
  L = readTranscript([...base, attachNote(700, 'd1', 'completed'), note(650, 'd2', 'running')]);
  assert.strictEqual(L.bg.length, 1);
  assert.strictEqual(L.bg[0].text, 'Suite two');
});
