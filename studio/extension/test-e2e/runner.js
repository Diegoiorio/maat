'use strict';
// Level 1: integration tests INSIDE a real VS Code (--extensionTestsPath). Started by tools/e2e.ps1, never by hand.
// The agents are fakes (test-e2e/agents/fake-agent.js) and the HOME is a throwaway folder. Results go to the JSON file
// named by MAAT_E2E_OUT; when run() settles VS Code closes. Only node:assert, no npm packages.
//
// This file lives inside the extension folder on purpose: require('vscode') then returns the SAME API object the
// extension uses, so the dialogs (modal confirmations, notifications, quick picks) can be answered by script.
const vscode = require('vscode');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const EXT_DIR = path.join(__dirname, '..');
const S = require(path.join(EXT_DIR, 'lib', 'studio.js'));
const CP = require(path.join(EXT_DIR, 'lib', 'checkpoints.js'));
const ATN = require(path.join(EXT_DIR, 'lib', 'attention.js'));
const TC = require(path.join(EXT_DIR, 'media', 'taskcolor.js'));
const MA = require(path.join(EXT_DIR, 'media', 'attn.js'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const gitOk = (cwd, ...a) => { try { git(cwd, ...a); return true; } catch { return false; } };
const same = (a, b) => path.normalize(String(a || '')).toLowerCase() === path.normalize(String(b || '')).toLowerCase();

// ---------- scripted answers to dialogs ----------
// rules: [{ re, pick }] matched against the message, consumed once; anything else is answered «no» (undefined), like
// a user who closes the dialog. Every dialog is recorded in the results.
const UI = { rules: [], log: [], patched: false };
function answerWith(...rules) { UI.rules.push(...rules.map(([re, pick]) => ({ re, pick }))); }
function patchDialogs() {
  const w = vscode.window;
  const label = x => (typeof x === 'string' ? x : x && (x.title || x.label)) || '';
  const ask = kind => async (msg, ...rest) => {
    const opts = rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]) && !('title' in rest[0]) ? rest.shift() : null;
    const items = rest.flat();
    const i = UI.rules.findIndex(r => r.re.test(String(msg)));
    let pick;
    if (i >= 0) {
      const r = UI.rules.splice(i, 1)[0];
      pick = items.find(x => (r.pick instanceof RegExp ? r.pick.test(label(x)) : label(x) === r.pick));
    }
    UI.log.push({ kind, modal: !!(opts && opts.modal), msg: String(msg).slice(0, 300), items: items.map(label), answer: pick ? label(pick) : null, at: Date.now() });
    return pick;
  };
  w.showWarningMessage = ask('warning');
  w.showInformationMessage = ask('info');
  w.showErrorMessage = ask('error');
  w.showQuickPick = async (items, o) => {
    const list = await items;
    const i = UI.rules.findIndex(r => r.re.test(String((o && (o.title || o.placeHolder)) || '')));
    let pick;
    if (i >= 0) { const r = UI.rules.splice(i, 1)[0]; pick = (list || []).find(x => (r.pick instanceof RegExp ? r.pick.test(x.label) : x.label === r.pick)); }
    UI.log.push({ kind: 'quickPick', msg: String((o && (o.title || o.placeHolder)) || ''), items: (list || []).map(x => x.label), answer: pick ? pick.label : null, at: Date.now() });
    return pick;
  };
  w.showInputBox = async o => { UI.log.push({ kind: 'inputBox', msg: String((o && (o.title || o.prompt)) || ''), answer: null, at: Date.now() }); return undefined; };
  UI.patched = w.showWarningMessage !== undefined && String(w.showWarningMessage).includes('UI.rules');
}

exports.run = async function run() {
  const outFile = process.env.MAAT_E2E_OUT;
  const R = { started: new Date().toISOString(), vscode: vscode.version, node: process.versions.node, platform: process.platform, tests: [], dialogs: UI.log, notes: [] };
  const save = () => { if (outFile) fs.writeFileSync(outFile, JSON.stringify(R, null, 2)); };
  const only = process.env.MAAT_E2E_ONLY ? new RegExp(process.env.MAAT_E2E_ONLY, 'i') : null;
  const ctx = {};
  // a test: name, needs (names of tests that must have passed), fn
  const passed = new Set();
  async function test(name, needs, fn) {
    if (only && !only.test(name)) return;
    const t0 = Date.now();
    const rec = { name, ok: false, ms: 0, details: [] };
    R.tests.push(rec);
    const miss = needs.filter(n => !passed.has(n));
    if (miss.length) { rec.skipped = `needs: ${miss.join(', ')}`; rec.ms = 0; save(); return; }
    try { await fn(d => rec.details.push(String(d))); rec.ok = true; passed.add(name); } catch (e) { rec.error = String(e && (e.stack || e.message) || e).split('\n').slice(0, 6).join('\n'); }
    rec.ms = Date.now() - t0;
    save();
  }

  let T = null, repo = null;
  const model = () => T.model();
  const proj = () => model().projects.find(p => same(p.repo, repo)) || model().projects[0];
  const taskById = id => (proj() ? proj().tasks.find(t => t.id === id) : null);
  // waits for pred(model) to be truthy, refreshing the model like the extension's own polling does
  async function waitFor(what, pred, ms = 45000, step = 250) {
    const end = Date.now() + ms;
    let last;
    for (;;) {
      await T.refresh();
      try { last = pred(model()); } catch { last = null; }
      if (last) return last;
      if (Date.now() > end) throw new Error(`timeout (${ms} ms) waiting for: ${what}`);
      await sleep(step);
    }
  }
  const act = (action, id, arg) => T.onMessage({ type: 'action', action, project: repo, id, arg });
  const posted = type => (T.e2e ? T.e2e.posted.filter(m => m.type === type) : []);
  const newTask = async (request, extra = {}) => {
    const before = new Set((proj() ? proj().tasks : []).map(t => t.id));
    await act('createTask', undefined, { request, mode: 'change', start: 'go', depth: 'minimal', ...extra });
    return waitFor(`task created for «${request}»`, () => proj().tasks.find(t => !before.has(t.id)), 30000);
  };
  const termOf = id => T.terminals.get(id);
  const watchPhases = id => {
    const seen = [];
    let stop = false;
    (async () => { while (!stop) { const t = taskById(id); if (t && (!seen.length || seen[seen.length - 1] !== `${t.at}:${t.st}`)) seen.push(`${t.at}:${t.st}`); await sleep(120); } })();
    return { seen, stop: () => { stop = true; } };
  };

  try {
    patchDialogs();
    // ---------- activation ----------
    await test('activation', [], async info => {
      const ext = vscode.extensions.getExtension('diegoiorio.maat-studio');
      assert.ok(ext, 'extension diegoiorio.maat-studio not found');
      const api = await ext.activate();
      assert.ok(ext.isActive, 'not active');
      assert.ok(api && api._test, 'no _test export');
      T = api._test;
      assert.ok(T.e2e, 'MAAT_STUDIO_E2E hooks off: the launcher must set MAAT_STUDIO_E2E=1');
      ctx.pkg = ext.packageJSON;
      info(`version ${ext.packageJSON.version}, VS Code ${vscode.version}, node ${process.versions.node}`);
      assert.ok(UI.patched, 'dialog answering hook not installed');
      repo = (vscode.workspace.workspaceFolders || [])[0].uri.fsPath;
      assert.ok(repo && fs.existsSync(path.join(repo, '.git')), `workspace is not a repo: ${repo}`);
    });

    await test('commands registered', ['activation'], async info => {
      const all = new Set(await vscode.commands.getCommands(true));
      const want = ctx.pkg.contributes.commands.map(c => c.command);
      const missing = want.filter(c => !all.has(c));
      info(`${want.length} contributed commands`);
      for (const extra of ['maatStudio.marksDiff', 'maatStudio.marksPick']) if (!all.has(extra)) missing.push(extra);
      assert.deepStrictEqual(missing, [], `not registered: ${missing.join(', ')}`);
    });

    await test('project and engines ready (fake claude and codex)', ['activation'], async info => {
      const m = await waitFor('project in the model and both engines ready', x => x.projects.length === 1 && x.setup && x.setup.engines.claude.ready && x.setup.engines.codex.ready && x, 60000, 500).catch(e => {
        const s = model().setup || {};
        info(`setup: ${JSON.stringify({ claude: s.engines && s.engines.claude, codex: s.engines && s.engines.codex })}`);
        throw e;
      });
      repo = m.projects[0].repo;
      info(`project ${m.projects[0].name}, base ${m.projects[0].base}, engine ${m.setup.engine}`);
      assert.strictEqual(m.projects[0].base, 'main');
      const env = m.projects[0].env || [];
      assert.ok(!env.some(e => e.level === 'error'), `environment errors: ${env.filter(e => e.level === 'error').map(e => e.key).join(', ')}`);
    });

    await test('tree view populated', ['project and engines ready (fake claude and codex)'], async info => {
      const top = await T.treeProvider.getChildren();
      assert.strictEqual(top.length, 1);
      assert.strictEqual(top[0].label, path.basename(repo));
      assert.strictEqual(top[0].contextValue, 'project');
      assert.ok(T.tree(), 'createTreeView not used (no badge possible)');
      info(`root: ${top[0].label} — ${top[0].description}`);
    });

    await test('panel opens and receives the model', ['project and engines ready (fake claude and codex)'], async info => {
      await vscode.commands.executeCommand('maatStudio.open');
      const panel = await waitFor('webview panel', () => T.panel(), 10000);
      const html = panel.webview.html;
      assert.match(html, /Content-Security-Policy/);
      const scripts = [...html.matchAll(/<script nonce="([^"]+)" src="([^"]+)"/g)];
      assert.ok(scripts.length > 30, `only ${scripts.length} scripts`);
      assert.ok(scripts.every(s => s[1] === scripts[0][1]), 'scripts with different nonces');
      // the real webview ran all its scripts: main.js (the last one) sends «ready»
      await waitFor('«ready» from the webview', () => T.e2e.received.some(m => m.type === 'ready'), 20000);
      const models = posted('model');
      assert.ok(models.length, 'no model posted');
      const last = models[models.length - 1].data;
      assert.strictEqual(last.projects.length, 1);
      const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs.map(x => x.label));
      assert.ok(tabs.includes('Maat Studio'), `tabs: ${tabs.join(' | ')}`);
      info(`${scripts.length} scripts, ${models.length} models posted, received: ${[...new Set(T.e2e.received.map(m => m.type))].join(',')}`);
    });

    // ---------- the full flow ----------
    await test('spec draft → task (worktree and branch)', ['panel opens and receives the model'], async info => {
      await act('specStart', undefined, { draft: { kind: 'guided', fields: { title: 'Export orders CSV', goal: 'Orders can be exported as CSV [e2e:ok] [e2e:slow]' } }, how: 'questions', depth: 'minimal' });
      const d = await waitFor('draft ready', () => proj().drafts.find(x => x.st === 'ready'), 30000);
      const dterm = T.terminals.get('d:' + d.id);
      assert.ok(dterm, 'no draft terminal');
      assert.ok(same(dterm.creationOptions.shellPath, process.env.MAAT_E2E_FAKE_CLAUDE), `draft shell ${dterm.creationOptions.shellPath}`);
      assert.match(dterm.creationOptions.shellArgs.join(' '), /--session-id [0-9a-f-]{36} \/maat:spec \.maat\/studio\/drafts\/.+\/brief\.md/);
      info(`draft ${d.id} ready, spec: ${String(d.spec || '').split('\n')[0]}`);
      await act('draftToTask', undefined, { id: d.id, depth: 'minimal' });
      const t = await waitFor('task from the spec', () => proj().tasks.find(x => x.draftId === d.id), 30000);
      ctx.main = t.id;
      ctx.mainPhases = watchPhases(t.id);
      assert.ok(t.hasSpec, 'task without spec');
      assert.ok(fs.existsSync(t.worktree), `no worktree ${t.worktree}`);
      assert.ok(fs.existsSync(path.join(t.worktree, '.maat', 'studio', 'spec.md')), 'spec.md not in the worktree');
      assert.ok(gitOk(repo, 'rev-parse', '--verify', `refs/heads/${t.branch}`), `branch ${t.branch} missing`);
      const wts = git(repo, 'worktree', 'list', '--porcelain');
      assert.ok(wts.toLowerCase().includes(path.basename(t.worktree).toLowerCase()), 'worktree not registered in git');
      info(`task ${t.id} «${t.title}» on ${t.branch} in ${path.basename(t.worktree)}`);
    });

    await test('fake agent works: phases progress to done', ['spec draft → task (worktree and branch)'], async info => {
      const t = await waitFor('task done', () => { const x = taskById(ctx.main); return x && x.st === 'done' && x; }, 60000, 200);
      ctx.mainPhases.stop();
      const seen = ctx.mainPhases.seen;
      // the sampler may stop just before the last change: the task the wait returned is the final sample
      if (seen[seen.length - 1] !== `${t.at}:${t.st}`) seen.push(`${t.at}:${t.st}`);
      const ats = [...new Set(seen.map(s => Number(s.split(':')[0])))];
      info(`observed at:st = ${seen.join(' → ')}`);
      const ev = (t.events || []).filter(e => e.type === 'status').map(e => e.step);
      info(`status events: ${ev.join(', ')}`);
      assert.ok(ats.includes(4), 'never reached «done»');
      const steps = new Set([...ev, ...ats.map(a => ['plan', 'code', 'review', 'try', 'done'][a])]);
      for (const s of ['plan', 'done']) assert.ok(steps.has(s), `phase ${s} never seen`);
      assert.ok(['code', 'review', 'try'].filter(s => steps.has(s)).length >= 2, `intermediate phases not seen: ${[...steps].join(',')}`);
      for (let i = 1; i < ats.length; i++) assert.ok(ats[i] >= ats[i - 1], `phases went back: ${ats.join(',')}`);
      assert.ok(t.files.some(f => /^src\/.+\.js$/.test(f.file)), `files: ${t.files.map(f => f.file).join(', ')}`);
      assert.ok(t.commits.length >= 1, 'no commit on the branch');
      assert.ok(t.sessionId, 'no session id');
      assert.ok(t.live && t.live.feed && t.live.feed.length, 'transcript not read (live feed empty)');
      assert.strictEqual(t.percent, 100);
      ctx.mainFile = t.files.find(f => /^src\/.+\.js$/.test(f.file)).file;
    });

    await test('task terminal has the task colour', ['spec draft → task (worktree and branch)'], async info => {
      const t = taskById(ctx.main);
      const term = termOf(t.id);
      assert.ok(term, 'no terminal');
      const o = term.creationOptions;
      assert.ok(same(o.shellPath, process.env.MAAT_E2E_FAKE_CLAUDE), `shell ${o.shellPath}`);
      assert.ok(o.color instanceof vscode.ThemeColor, 'no colour');
      assert.strictEqual(o.color.id, TC.taskColor(t.id).ansi);
      assert.ok(o.iconPath && o.iconPath.id === 'hubot' && o.iconPath.color && o.iconPath.color.id === TC.taskColor(t.id).ansi, 'icon not coloured');
      assert.strictEqual(o.env.MAAT_STUDIO_TASK, t.id);
      const real = vscode.window.terminals.find(x => x === term);
      assert.ok(real, 'terminal not in vscode.window.terminals');
      info(`«${term.name}» colour ${o.color.id}, args ${JSON.stringify(o.shellArgs).slice(0, 160)}`);
    });

    await test('run tests (node --test in the temp repo)', ['fake agent works: phases progress to done'], async info => {
      await S.saveSettings(repo, { testCommand: 'node --test' });
      await T.refresh();
      const t0 = taskById(ctx.main);
      await act('runTests', t0.id);
      const t = await waitFor('green test run', () => { const x = taskById(ctx.main); const r = (x.testRuns || []).slice(-1)[0]; return r && x; }, 60000);
      const r = t.testRuns.slice(-1)[0];
      info(`ok=${r.ok} passed=${r.passed} failed=${r.failed} code=${r.code} ${Math.round(r.ms)} ms; tail: ${String(r.tail || '').slice(-200).replace(/\s+/g, ' ')}`);
      assert.ok(r.ok, 'tests red');
      assert.ok(r.passed >= 2, `passed ${r.passed}`);
      assert.strictEqual(t.testState, 'fresh');
      ctx.greenRuns = t.testRuns.slice();
    });

    await test('targeted tests: first the related test files, then all the tests', ['run tests (node --test in the temp repo)'], async info => {
      const runs = ctx.greenRuns;
      const tg = runs.filter(x => x.targeted);
      info(`runs: ${runs.map(x => `${x.targeted ? 'targeted' : 'all'}:${x.ok ? 'green' : 'red'}:${x.command}`).join(' | ')}`);
      assert.ok(tg.length >= 1, 'no targeted run (lib/targeted.js)');
      assert.ok(tg[tg.length - 1].ok, 'targeted run red');
      assert.ok((tg[tg.length - 1].targetedFiles || []).some(f => /^test\/.+\.test\.js$/.test(f)), `targeted files: ${JSON.stringify(tg[tg.length - 1].targetedFiles)}`);
      const last = runs[runs.length - 1];
      assert.ok(!last.targeted, 'the last run must be the full suite: only that one counts for the merge');
      assert.ok(runs.indexOf(tg[tg.length - 1]) < runs.length - 1, 'targeted run after the full one');
    });

    await test('restore point before the turn, and restore', ['fake agent works: phases progress to done'], async info => {
      const t = taskById(ctx.main);
      const cps = await CP.list(t.worktree, t.id);
      info(`points: ${cps.map(c => `${c.n}:${c.reason}`).join(', ')}`);
      assert.ok(cps.length >= 1, 'no restore point');
      const start = cps.find(c => c.reason === 'start') || cps[cps.length - 1];
      const file = path.join(t.worktree, ...ctx.mainFile.split('/'));
      assert.ok(fs.existsSync(file));
      answerWith([/^Riportare i file di/, 'Torna a questo punto']);
      await act('cpRestore', t.id, start.n);
      assert.ok(!fs.existsSync(file), 'file still there after restoring the point taken before the turn');
      const tl = posted('timeline').slice(-1)[0];
      assert.ok(tl && tl.id === t.id, 'timeline not posted after the restore');
      // back: the point «before the restore» saved automatically
      const now = await CP.list(t.worktree, t.id);
      const back = now.find(c => c.reason === 'before-restore') || now[0];
      info(`after restore: ${now.map(c => `${c.n}:${c.reason}:${c.label || ''}`).join(', ')}`);
      answerWith([/^Riportare i file di/, 'Torna a questo punto']);
      await act('cpRestore', t.id, back.n);
      assert.ok(fs.existsSync(file), 'file not back after restoring «before the restore»');
      assert.strictEqual(git(t.worktree, 'status', '--porcelain', '--', 'src', 'test'), '', 'worktree not clean after going back');
    });

    await test('conversation search finds the transcript', ['fake agent works: phases progress to done'], async info => {
      const t = taskById(ctx.main);
      const word = `zibaldone-${path.basename(ctx.mainFile, '.js')}`;
      await T.onMessage({ type: 'search', project: repo, q: word, seq: 4242 });
      const r = posted('searchResults').find(m => m.seq === 4242);
      assert.ok(r, 'no searchResults');
      info(`${r.hits.length} hits for «${word}» in ${r.ms} ms: ${r.hits.slice(0, 3).map(h => `${h.kind}:${h.title}`).join(' | ')}`);
      assert.ok(r.hits.some(h => h.task === t.id && h.kind === 'turn'), 'no hit in the task transcript');
      await T.onMessage({ type: 'search', project: '*', q: 'parola-che-non-esiste-xyz', seq: 4243 });
      assert.strictEqual(posted('searchResults').find(m => m.seq === 4243).hits.length, 0);
    });

    await test('merge (main has the change)', ['run tests (node --test in the temp repo)'], async info => {
      const t = taskById(ctx.main);
      answerWith([/^Prima di unire/, 'Esegui i test'], [/^Unire «/, 'Unisci'], [/è unita in/, 'Più tardi']);
      const celebrated = posted('celebrate').length;
      await act('merge', t.id);
      const m = await waitFor('task merged', () => { const x = taskById(ctx.main); return x && x.st === 'merged' && x; }, 30000);
      assert.ok(gitOk(repo, 'cat-file', '-e', `main:${ctx.mainFile}`), `main has no ${ctx.mainFile}`);
      assert.ok(m.mergeCommit, 'no merge commit recorded');
      info(`merged ${m.mergeCommit && m.mergeCommit.slice(0, 8)}; dialogs: ${UI.log.slice(-3).map(d => `${d.msg.slice(0, 40)}→${d.answer}`).join(' | ')}`);
      assert.ok(posted('celebrate').length > celebrated, 'no celebration after a merge with green tests');
    });

    await test('revert the merge', ['merge (main has the change)'], async info => {
      const t = taskById(ctx.main);
      answerWith([/^Annullare l'unione/, 'Annulla l\'unione']);
      await act('revert', t.id);
      await waitFor('task marked reverted', () => { const x = taskById(ctx.main); return x && x.reverted; }, 20000);
      assert.ok(!gitOk(repo, 'cat-file', '-e', `main:${ctx.mainFile}`), 'main still has the file after the revert');
      info(`main: ${git(repo, 'log', '--oneline', '-3').replace(/\n/g, ' | ')}`);
    });

    // ---------- scenarios ----------
    await test('scenario question: waits for you, badge, answer', ['panel opens and receives the model'], async info => {
      const t0 = await newTask('Choose the output format [e2e:question]');
      ctx.q = t0.id;
      const t = await waitFor('task waiting for an answer', () => { const x = taskById(ctx.q); return x && x.st === 'you' && x; }, 40000);
      assert.strictEqual(t.questions.length, 1);
      assert.deepStrictEqual(t.questions[0].options.map(o => o.label), ['CSV', 'JSON']);
      const n = ATN.badgeCount(model().projects);
      const badge = T.tree().badge;
      info(`badge ${badge && badge.value} (${badge && badge.tooltip}), items: ${MA.items(model().projects).map(i => i.kind).join(',')}`);
      assert.ok(n >= 1 && badge && badge.value === n, `badge ${badge && badge.value} vs ${n}`);
      assert.ok(MA.items(model().projects).some(i => i.kind === 'question' && i.task === ctx.q));
      await act('answer', t.id, 'CSV');
      await waitFor('task done after the answer', () => { const x = taskById(ctx.q); return x && x.st === 'done'; }, 40000);
      const b2 = T.tree().badge;
      info(`badge after: ${b2 && b2.value}; items: ${MA.items(model().projects).map(i => i.kind).join(',')}`);
      assert.ok(!MA.items(model().projects).some(i => i.kind === 'question' && i.task === ctx.q));
      assert.strictEqual(b2 ? b2.value : 0, ATN.badgeCount(model().projects));
    });

    await test('scenario red tests', ['run tests (node --test in the temp repo)'], async info => {
      const t0 = await newTask('Compute the discount [e2e:red]');
      ctx.red = t0.id;
      await waitFor('red task done', () => { const x = taskById(ctx.red); return x && x.st === 'done'; }, 40000);
      await act('runTests', ctx.red);
      const t = await waitFor('test run', () => { const x = taskById(ctx.red); return (x.testRuns || []).length && x; }, 60000);
      const r = t.testRuns.slice(-1)[0];
      info(`ok=${r.ok} passed=${r.passed} failed=${r.failed}; dialog: ${(UI.log.filter(d => /Test rossi/.test(d.msg)).slice(-1)[0] || {}).msg}`);
      assert.strictEqual(r.ok, false);
      assert.ok(r.failed >= 1, `failed ${r.failed}`);
      assert.ok(MA.items(model().projects).some(i => i.kind === 'tests' && i.task === ctx.red), 'red tests not in «waiting for you»');
      assert.ok(UI.log.some(d => /Test rossi|Test mirati rossi/.test(d.msg)), 'no warning for red tests');
      // test mirati rossi: ci si ferma lì, la suite completa non parte
      info(`runs: ${t.testRuns.map(x => `${x.targeted ? 'targeted' : 'all'}:${x.ok ? 'green' : 'red'}`).join(' | ')}`);
      assert.ok(r.targeted, 'red targeted run expected as the last one (the full suite does not start after a red targeted run)');
    });

    await test('scenario error: the task stops', ['panel opens and receives the model'], async info => {
      const t0 = await newTask('Break the build [e2e:error]');
      ctx.err = t0.id;
      const t = await waitFor('task stopped', () => { const x = taskById(ctx.err); return x && x.st === 'stop' && x; }, 40000);
      info(`state «${t.state}», terminal exit ${JSON.stringify(termOf(t.id) && termOf(t.id).exitStatus)}`);
      assert.match(t.state, /Errore/);
      assert.ok(MA.items(model().projects).some(i => i.kind === 'stop' && i.task === ctx.err));
      // removing a stopped task with unmerged changes asks twice
      answerWith([/^Eliminare «/, 'Elimina'], [/./, 'Elimina comunque']);
      await act('remove', t.id);
      await waitFor('task removed', () => !taskById(ctx.err), 20000);
      assert.ok(!fs.existsSync(t.worktree), 'worktree still on disk');
    });

    await test('conflict foresight: two tasks on the same line', ['project and engines ready (fake claude and codex)'], async info => {
      const a = await newTask('Rename the label to alpha [e2e:shared=alpha]');
      const b = await newTask('Rename the label to beta [e2e:shared=beta]');
      ctx.ca = a.id; ctx.cb = b.id;
      try {
        await waitFor('both conflict tasks done', () => taskById(ctx.ca).st === 'done' && taskById(ctx.cb).st === 'done', 120000);
      } catch (e) {
        const st = id => { const t = taskById(id); return t ? `${t.title}: ${t.st} ${t.step || ''} «${t.note || ''}»` : id; };
        info(`states: ${st(ctx.ca)} | ${st(ctx.cb)} (see fake-agent.log next to results.json)`);
        throw e;
      }
      const p = await waitFor('foresight conflict', x => { const pp = x.projects[0]; const c = pp.conflicts; return c && c.pairs.find(y => [y.a, y.b].sort().join() === [ctx.ca, ctx.cb].sort().join() && y.state === 'conflict') && pp; }, 60000, 600);
      const pair = p.conflicts.pairs.find(y => y.state === 'conflict');
      info(`pair ${pair.state}, files ${JSON.stringify(pair.files).slice(0, 200)}, lines ${pair.lines}; links: ${p.links.map(l => `${l.kind}:${(l.files || []).join('+')}`).join(' | ')}`);
      assert.ok(p.links.some(l => (l.files || []).includes('shared.js')), 'shared.js not reported as a shared file');
      assert.ok(p.conflicts.conflicts >= 1);
    });

    await test('editor marks: decorations and CodeLens with 2 tasks', ['conflict foresight: two tasks on the same line'], async info => {
      await vscode.workspace.getConfiguration('maatStudio').update('editorMarks', true, vscode.ConfigurationTarget.Global);
      const uri = vscode.Uri.file(path.join(repo, 'shared.js'));
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, { preview: false });
      const mk = T.marks();
      await mk.now();
      const info0 = await waitFor('marks for shared.js', () => { const s = [...mk._state.entries()].find(([k]) => same(k, uri.fsPath)); return s && s[1] && s[1].marks.length >= 2 && s[1]; }, 20000);
      const painted = [...mk._painted.entries()].find(([k]) => same(k, uri.fsPath));
      info(`marks: ${info0.marks.map(m => `${m.initials}:${m.ranges.map(r => r.start + '-' + r.end).join(',')}`).join(' | ')}; painted ${painted && painted[1]}`);
      assert.ok(painted && painted[1] > 0, 'no decorations painted');
      const lenses = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', uri);
      const ours = (lenses || []).filter(l => l.command && l.command.command === 'maatStudio.marksPick');
      info(`CodeLens: ${ours.map(l => l.command.title).join(' | ')}`);
      assert.ok(ours.some(l => l.command.arguments[0].tasks.length === 2), 'no CodeLens with the two tasks');
      ctx.marksUri = uri;
    });

    await test('setting editorMarks off removes the decorations', ['editor marks: decorations and CodeLens with 2 tasks'], async info => {
      const mk = T.marks();
      await vscode.workspace.getConfiguration('maatStudio').update('editorMarks', false, vscode.ConfigurationTarget.Global);
      await sleep(400);
      await mk.now();
      const painted = [...mk._painted.entries()].find(([k]) => same(k, ctx.marksUri.fsPath));
      const lenses = (await vscode.commands.executeCommand('vscode.executeCodeLensProvider', ctx.marksUri)) || [];
      info(`painted ${painted && painted[1]}, state ${mk._state.size}, our lenses ${lenses.filter(l => l.command && /^maatStudio\./.test(l.command.command)).length}`);
      assert.strictEqual(painted && painted[1], 0, 'decorations still painted');
      assert.ok(!lenses.some(l => l.command && l.command.command === 'maatStudio.marksPick'), 'CodeLens still there');
      await vscode.workspace.getConfiguration('maatStudio').update('editorMarks', true, vscode.ConfigurationTarget.Global);
      await mk.now();
      const again = [...mk._painted.entries()].find(([k]) => same(k, ctx.marksUri.fsPath));
      assert.ok(again && again[1] > 0, 'decorations not back after turning the setting on again');
    });

    await test('two attempts with two engines (fake claude + fake codex)', ['project and engines ready (fake claude and codex)'], async info => {
      const before = new Set(proj().tasks.map(t => t.id));
      await act('createTask', undefined, { request: 'Add a health endpoint [e2e:ok]', mode: 'change', start: 'go', depth: 'minimal', attempts: 2, engines: ['claude', 'codex'] });
      const pair = await waitFor('two attempts', () => { const n = proj().tasks.filter(t => !before.has(t.id)); return n.length === 2 && n; }, 30000);
      const engines = pair.map(t => t.engine).sort();
      info(`attempts: ${pair.map(t => `${t.title} (${t.engine})`).join(' | ')}`);
      assert.deepStrictEqual(engines, ['claude', 'codex']);
      const cx = pair.find(t => t.engine === 'codex'), cl = pair.find(t => t.engine === 'claude');
      assert.ok(same(termOf(cx.id).creationOptions.shellPath, process.env.MAAT_E2E_FAKE_CODEX), 'codex attempt not started with codexPath');
      assert.ok(same(termOf(cl.id).creationOptions.shellPath, process.env.MAAT_E2E_FAKE_CLAUDE));
      const done = await waitFor('both attempts done', () => { const a = taskById(cx.id), b = taskById(cl.id); return a.st === 'done' && b.st === 'done' && [a, b]; }, 60000);
      info(`codex session ${done[0].sessionId}, live feed ${done[0].live && done[0].live.feed.length}; altState ${done.map(t => t.altState).join(',')}`);
      assert.ok(done[0].sessionId, 'codex session not found from the rollout file');
      assert.ok(done.every(t => t.altState === 'choose'), 'attempts not «to choose»');
      const top = await T.treeProvider.getChildren();
      const kids = await T.treeProvider.getChildren(top[0]);
      const group = kids.find(k => k.group);
      assert.ok(group, `no group node in the tree: ${kids.map(k => k.label).join(' | ')}`);
      ctx.attempts = done.map(t => t.id);
    });

    // ---------- features added after the first harness ----------
    await test('panel mode: essential and full (setting, model, panel)', ['panel opens and receives the model'], async info => {
      const cfg = () => vscode.workspace.getConfiguration('maatStudio').get('panelMode');
      for (const mode of ['essential', 'full']) {
        const n = posted('model').length;
        await T.onMessage({ type: 'action', action: 'setPanelMode', project: '', arg: { id: mode } });
        assert.strictEqual(cfg(), mode, `setting ${cfg()}`);
        const m = posted('model').slice(n).pop();
        assert.ok(m && m.data.panelMode === mode, `model posted with panelMode ${m && m.data.panelMode}`);
        await T.refresh();
        assert.strictEqual(model().panelMode, mode);
      }
      await T.onMessage({ type: 'action', action: 'setPanelMode', project: '', arg: { id: 'nonsense' } });
      assert.strictEqual(cfg(), 'full', 'an unknown mode must not be written');
      info('essential → full, unknown value ignored');
    });

    await test('update from main: clean update, then undo', ['scenario question: waits for you, badge, answer'], async info => {
      const t = taskById(ctx.q);
      fs.writeFileSync(path.join(repo, 'NOTES.md'), 'notes from main\n');
      git(repo, 'add', 'NOTES.md'); git(repo, 'commit', '-q', '-m', 'main: notes');
      const before = git(t.worktree, 'rev-parse', 'HEAD');
      answerWith([/Salva in un commit e aggiorna|ha modifiche/, /^Salva in un commit e aggiorna$/]);
      await act('updateBase', t.id);
      assert.ok(gitOk(repo, 'merge-base', '--is-ancestor', 'main', t.branch), 'the task branch does not contain main after the update');
      assert.ok(fs.existsSync(path.join(t.worktree, 'NOTES.md')), 'NOTES.md not in the task worktree');
      const ev = await waitFor('«updated» event', () => (taskById(ctx.q).events || []).find(e => e.type === 'updated'), 10000);
      info(`HEAD ${before.slice(0, 8)} → ${git(t.worktree, 'rev-parse', 'HEAD').slice(0, 8)}; event «${ev.text}»; dialogs ${UI.log.slice(-2).map(d => d.msg.slice(0, 50)).join(' | ')}`);
      assert.ok(UI.log.some(d => /aggiornata da main/.test(d.msg)), 'no «updated» notification');
      // «Annulla l'aggiornamento»: il ramo torna dov'era
      await act('undoUpdate', t.id);
      assert.strictEqual(git(t.worktree, 'rev-parse', 'HEAD'), before, 'branch not back after the undo');
      assert.ok(!fs.existsSync(path.join(t.worktree, 'NOTES.md')), 'NOTES.md still there after the undo');
    });

    await test('update from main: conflict, nothing changed', ['conflict foresight: two tasks on the same line'], async info => {
      const t = taskById(ctx.ca);
      const lines = fs.readFileSync(path.join(repo, 'shared.js'), 'utf8').split('\n');
      lines[2] = 'exports.label = "gamma from main";';
      fs.writeFileSync(path.join(repo, 'shared.js'), lines.join('\n'));
      git(repo, 'add', 'shared.js'); git(repo, 'commit', '-q', '-m', 'main: gamma');
      const before = git(t.worktree, 'rev-parse', 'HEAD');
      answerWith([/va in conflitto/, /^Lascia com'è$/]);
      await act('updateBase', t.id);
      const d = UI.log.filter(x => /va in conflitto/.test(x.msg)).pop();
      assert.ok(d, `no conflict dialog; dialogs: ${UI.log.slice(-3).map(x => x.msg.slice(0, 60)).join(' | ')}`);
      info(`dialog «${d.msg.slice(0, 120)}» → ${d.answer}`);
      assert.match(d.msg, /shared\.js/);
      assert.strictEqual(git(t.worktree, 'rev-parse', 'HEAD'), before, 'the branch moved after a conflicting update');
      assert.strictEqual(git(t.worktree, 'status', '--porcelain', '--', 'shared.js'), '', 'shared.js left with conflict markers');
      assert.ok(!gitOk(t.worktree, 'rev-parse', '--verify', '-q', 'MERGE_HEAD'), 'a merge left in progress');
    });

    await test('second-agent review: fake reviewer writes the JSON, findings become comments', ['scenario question: waits for you, badge, answer'], async info => {
      const t = taskById(ctx.q);
      await act('secondReview', t.id, 'codex');
      const key = `r:${t.id}`;
      // il revisore finto finisce in un secondo: il terminale può essere già chiuso; se c'è ancora, deve essere codex
      const term = T.terminals.get(key);
      if (term) assert.ok(same(term.creationOptions.shellPath, process.env.MAAT_E2E_FAKE_CODEX), `reviewer shell ${term.creationOptions.shellPath}`);
      assert.match(fs.readFileSync(path.join(path.dirname(process.env.MAAT_E2E_OUT || path.join(process.env.MAAT_E2E_WORK, 'results.json')), 'fake-agent.log'), 'utf8'), new RegExp(`\\[codex [^\\]]*\\] review written`), 'the fake codex reviewer did not run');
      const sr = await waitFor('review done', () => { const x = taskById(ctx.q); return x.secondReview && x.secondReview.state !== 'running' && x.secondReview; }, 60000, 500);
      info(`review ${JSON.stringify(sr)}`);
      assert.strictEqual(sr.state, 'done');
      assert.strictEqual(sr.count, 1);
      const RV = require(path.join(EXT_DIR, 'lib', 'review.js'));
      const comments = await RV.comments(repo, t.id);
      const mine = (comments || []).filter(c => c.by === 'reviewer');
      info(`comments: ${mine.map(c => `${c.file}:${c.line} ${String(c.text).split('\n')[0]}`).join(' | ')}`);
      assert.ok(mine.some(c => /Fake finding/.test(c.text) && /^src\//.test(c.file)), 'reviewer finding not imported as a comment');
    });

    await test('open a pull request: local bare remote, mocked GitHub API', ['scenario question: waits for you, badge, answer'], async info => {
      const http = require('http');
      const calls = [];
      const prs = [];
      const srv = http.createServer((req, res) => {
        let b = ''; req.on('data', c => { b += c; });
        req.on('end', () => {
          calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body: b ? JSON.parse(b) : null });
          res.setHeader('Content-Type', 'application/json');
          if (req.method === 'GET' && /^\/repos\/e2e-owner\/shop\/pulls\?/.test(req.url)) { res.end(JSON.stringify(prs)); return; }
          if (req.method === 'POST' && req.url === '/repos/e2e-owner/shop/pulls') {
            const j = JSON.parse(b); const pr = { number: 7, html_url: 'http://127.0.0.1/e2e-owner/shop/pull/7', title: j.title, draft: !!j.draft, state: 'open', head: { ref: j.head } };
            prs.push(pr); res.statusCode = 201; res.end(JSON.stringify(pr)); return;
          }
          res.statusCode = 404; res.end(JSON.stringify({ message: 'Not Found' }));
        });
      });
      await new Promise(r => srv.listen(0, '127.0.0.1', r));
      const bare = path.join(process.env.MAAT_E2E_WORK, 'remote-shop.git');
      const env0 = { api: process.env.MAAT_STUDIO_GH_API, token: process.env.MAAT_STUDIO_GH_TOKEN };
      try {
        git(path.dirname(bare), 'init', '-q', '--bare', bare);
        // the remote looks like GitHub (owner/repo for the API) but pushes go to the local bare repository; any other
        // git network access from this repository goes to a dead proxy: never the real GitHub
        if (!gitOk(repo, 'remote', 'get-url', 'origin')) git(repo, 'remote', 'add', 'origin', 'https://github.com/e2e-owner/shop.git');
        git(repo, 'config', 'remote.origin.pushurl', bare);
        git(repo, 'config', 'http.proxy', 'http://127.0.0.1:9');
        git(repo, 'push', '-q', 'origin', 'main');
        process.env.MAAT_STUDIO_GH_API = `http://127.0.0.1:${srv.address().port}`;
        process.env.MAAT_STUDIO_GH_TOKEN = 'e2e-token-123456';
        await T.refresh();
        const t = taskById(ctx.q);
        answerWith([/^Aprire la pull request di/, 'Apri la pull request']);
        await act('openPr', t.id);
        assert.ok(gitOk(bare, 'rev-parse', '--verify', `refs/heads/${t.branch}`), 'branch not pushed to the bare remote');
        const post = calls.find(c => c.method === 'POST');
        info(`API calls: ${calls.map(c => `${c.method} ${c.url.split('?')[0]}`).join(' | ')}`);
        assert.ok(post, 'no POST /pulls');
        assert.strictEqual(post.body.head, t.branch);
        assert.strictEqual(post.body.base, 'main');
        assert.strictEqual(post.auth, 'Bearer e2e-token-123456');
        assert.ok(String(post.body.body || '').length > 20, 'empty PR description');
        const tp = await waitFor('PR in the model', () => { const x = taskById(ctx.q); return x.pr && x.pr.number === 7 && x; }, 10000);
        assert.ok((tp.events || []).some(e => /Pull request #7 aperta/.test(e.text || '')), 'no activity event for the PR');
        // again: the PR is reused, never a duplicate
        answerWith([/^Aprire la pull request di/, 'Apri la pull request']);
        await act('openPr', t.id);
        assert.strictEqual(calls.filter(c => c.method === 'POST').length, 1, 'a second PR was created');
        assert.ok(posted('toast').some(m => /era già aperta/.test(m.text)), 'no «already open» toast');
      } finally {
        process.env.MAAT_STUDIO_GH_API = env0.api || ''; if (!env0.api) delete process.env.MAAT_STUDIO_GH_API;
        process.env.MAAT_STUDIO_GH_TOKEN = env0.token || ''; if (!env0.token) delete process.env.MAAT_STUDIO_GH_TOKEN;
        srv.close();
      }
    });

    await test('activity texts follow the current language', ['update from main: clean update, then undo'], async info => {
      const t = taskById(ctx.q);
      const it = (t.events || []).find(e => e.type === 'updated');
      assert.ok(it && it.msg && it.msg.k, 'the event has no key (msg)');
      await vscode.workspace.getConfiguration('maatStudio').update('language', 'en', vscode.ConfigurationTarget.Global);
      try {
        const en = await waitFor('event in English', () => { const x = (taskById(ctx.q).events || []).find(e => e.type === 'updated'); return x && /^Updated from main/.test(x.text) && x; }, 10000);
        info(`it «${it.text}» → en «${en.text}»`);
      } finally { await vscode.workspace.getConfiguration('maatStudio').update('language', 'it', vscode.ConfigurationTarget.Global); }
    });

    await test('folders in the file manager: project and task, tree menu, missing worktree', ['scenario question: waits for you, badge, answer'], async info => {
      // revealFileInOS and the clipboard are intercepted: no Explorer window, the real clipboard is not touched
      const cmds = vscode.commands, origExec = cmds.executeCommand, revealed = [];
      cmds.executeCommand = async (id, ...rest) => { if (id === 'revealFileInOS') { revealed.push(rest[0] && rest[0].fsPath); return; } return origExec.call(cmds, id, ...rest); };
      const clip = vscode.env.clipboard, origWrite = clip.writeText, copied = [];
      let clipPatched = false;
      try { clip.writeText = async s => { copied.push(s); }; clipPatched = clip.writeText !== origWrite; } catch { /* read-only: copy is covered by the unit test */ }
      try {
        const t = taskById(ctx.q);
        assert.ok(model().revealLabel, 'the model carries the platform label');
        await T.onMessage({ type: 'action', action: 'reveal', project: repo });
        assert.ok(same(revealed.pop(), repo), 'project folder');
        await T.onMessage({ type: 'action', action: 'reveal', project: repo, id: t.id });
        assert.ok(same(revealed.pop(), t.worktree), 'task worktree');
        const top = await T.treeProvider.getChildren();
        const pi = top.find(x => same(x.repo, repo));
        const ti = (await T.treeProvider.getChildren(pi)).find(x => x.taskId === t.id);
        assert.ok(pi && pi.contextValue === 'project' && ti && ti.contextValue === 'task', 'tree items have their context');
        await vscode.commands.executeCommand('maatStudio.revealFolder', ti);
        assert.ok(same(revealed.pop(), t.worktree), 'command from the tree item');
        await vscode.commands.executeCommand('maatStudio.revealFolder', { webviewSection: 'project', repo });
        assert.ok(same(revealed.pop(), repo), 'command from the panel context menu');
        if (clipPatched) {
          await T.onMessage({ type: 'action', action: 'copyPath', project: repo, id: t.id });
          assert.ok(same(copied.pop(), t.worktree), 'path copied');
        }
        // the worktree moved away: nothing is revealed, the panel gets the fixes
        let moved = false;
        try { fs.renameSync(t.worktree, t.worktree + '-moved'); moved = true; } catch (e) { info(`worktree busy (${e.code}): missing-folder case left to the unit test`); }
        if (moved) try {
          // (onMessage called directly rejects; from the webview the same error goes to showError with these fixes)
          let err = null;
          await T.onMessage({ type: 'action', action: 'reveal', project: repo, id: t.id }).catch(e => { err = e; });
          assert.strictEqual(revealed.length, 0, 'a missing folder is not revealed');
          const ERRM = require(path.join(EXT_DIR, 'lib', 'errors.js'));
          const fx = ERRM.classify(err, { task: true });
          assert.ok(fx && fx.code === 'task-folder-missing' && fx.actions.some(a => a.id === 'refresh'), `error: ${err && err.message}`);
        } finally { fs.renameSync(t.worktree + '-moved', t.worktree); }
        info(`label «${model().revealLabel}», clipboard ${clipPatched ? 'intercepted' : 'read-only (skipped)'}`);
      } finally {
        cmds.executeCommand = origExec;
        if (clipPatched) clip.writeText = origWrite;
      }
    });

    await test('model fixture for the panel (level 2)', [], async info => {
      if (!T) throw new Error('not activated');
      const dir = process.env.MAAT_E2E_WORK;
      if (!dir) throw new Error('MAAT_E2E_WORK not set');
      await T.refresh({ simulate: true });
      fs.writeFileSync(path.join(dir, 'model-flow.json'), JSON.stringify(model(), null, 1));
      const p = proj();
      info(`model-flow.json: ${p.tasks.length} tasks (${p.tasks.map(t => t.st).join(',')}), ${p.drafts.length} drafts`);
    });
  } catch (e) {
    R.notes.push('runner crashed: ' + (e.stack || e.message));
  } finally {
    try { for (const t of vscode.window.terminals) t.dispose(); } catch { /* chiusi */ }
    R.finished = new Date().toISOString();
    R.summary = { total: R.tests.length, passed: R.tests.filter(t => t.ok).length, failed: R.tests.filter(t => !t.ok && !t.skipped).length, skipped: R.tests.filter(t => t.skipped).length };
    save();
    await sleep(500);
  }
};
