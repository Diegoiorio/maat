'use strict';
require('./lang-it');
// #9 Issue di GitHub: elenco dalle Issue aperte (gh, oppure l'API REST), task da una Issue con il riferimento #N
// nei messaggi di commit. Nessuna rete vera: gh finto e un server HTTP locale al posto di api.github.com.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-issues-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT, 'projects'); // mai i trascritti veri
process.env.MAAT_STUDIO_GH = 'off'; // mai il gh vero: ogni test mette il suo
process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9'; // mai api.github.com
const GI = require('../lib/issues');
const A = require('../lib/actions');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
let n = 0;
function fixture(remote = 'https://github.com/acme/negozio.git') {
  const repo = path.join(ROOT, `negozio${++n}`);
  fs.mkdirSync(repo);
  sh(ROOT, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  if (remote) sh(repo, 'remote', 'add', 'origin', remote);
  return repo;
}
// un gh finto: scrive i suoi argomenti in un file e risponde con il JSON dato (o esce con 1)
function fakeGh(json, code = 0) {
  const dir = fs.mkdtempSync(path.join(ROOT, 'gh-'));
  const file = path.join(dir, 'gh'), log = path.join(dir, 'args');
  fs.writeFileSync(path.join(dir, 'out.json'), json);
  fs.writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\ncat '${dir}/out.json'\nexit ${code}\n`, { mode: 0o755 });
  return { file, args: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : null) };
}
// GitHub finto in-process
async function fakeApi(handler) {
  const reqs = [];
  const srv = http.createServer((req, res) => { reqs.push({ url: req.url, headers: req.headers }); handler(req, res); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, reqs, close: () => new Promise(r => srv.close(r)) };
}
const ISSUES = JSON.stringify([
  { number: 7, title: 'Coupon una volta sola', body: 'Il coupon va usato una volta.', labels: [{ name: 'bug' }], url: 'https://github.com/acme/negozio/issues/7' },
  { number: 9, title: 'Esporta CSV', body: '', labels: [], url: 'https://github.com/acme/negozio/issues/9' },
]);

test('owner/repo dalle URL di remote GitHub; le altre no', () => {
  for (const u of ['https://github.com/acme/negozio.git', 'https://github.com/acme/negozio', 'git@github.com:acme/negozio.git', 'ssh://git@github.com/acme/negozio.git', 'https://user@github.com/acme/negozio/'])
    assert.deepStrictEqual(GI.parseRemote(u), { owner: 'acme', repo: 'negozio' }, u);
  for (const u of ['https://gitlab.com/acme/negozio.git', 'git@example.com:acme/negozio.git', '', 'https://github.com/acme']) assert.strictEqual(GI.parseRemote(u), null, u);
});

test('con gh: elenco dalle Issue aperte del repository del remote', async () => {
  const repo = fixture();
  const gh = fakeGh(ISSUES);
  process.env.MAAT_STUDIO_GH = gh.file;
  try {
    const r = await GI.listIssues(repo);
    assert.strictEqual(r.via, 'gh');
    assert.deepStrictEqual([r.owner, r.repo], ['acme', 'negozio']);
    assert.deepStrictEqual(r.issues.map(i => i.number), [7, 9]);
    assert.deepStrictEqual(r.issues[0].labels, ['bug']);
    const args = gh.args();
    assert.deepStrictEqual(args.slice(0, 3), ['issue', 'list', '--repo']);
    assert.strictEqual(args[3], 'acme/negozio');
    assert.ok(args.includes('--json') && args.includes('number,title,body,labels,url'), args.join(' '));
  } finally { process.env.MAAT_STUDIO_GH = 'off'; }
});

test('gh in errore: ripiego sull\'API, senza le pull request e senza token verso un\'URL non di GitHub', async () => {
  const repo = fixture('git@github.com:acme/negozio.git');
  const gh = fakeGh('non autenticato', 1);
  const api = await fakeApi((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([
      { number: 3, title: 'Login lento', body: 'Ci mette 10 s', labels: [{ name: 'perf' }], html_url: 'https://github.com/acme/negozio/issues/3' },
      { number: 4, title: 'Una PR', body: 'x', labels: [], html_url: 'https://github.com/acme/negozio/pull/4', pull_request: { url: 'x' } },
    ]));
  });
  process.env.MAAT_STUDIO_GH = gh.file; process.env.MAAT_STUDIO_GH_API = api.base;
  try {
    const r = await GI.listIssues(repo);
    assert.ok(gh.args(), 'gh provato per primo');
    assert.strictEqual(r.via, 'api');
    assert.deepStrictEqual(r.issues.map(i => i.number), [3], 'la pull request è esclusa');
    assert.strictEqual(r.issues[0].url, 'https://github.com/acme/negozio/issues/3');
    assert.strictEqual(api.reqs.length, 1);
    assert.match(api.reqs[0].url, /^\/repos\/acme\/negozio\/issues\?state=open/);
    assert.strictEqual(api.reqs[0].headers.authorization, undefined, 'nessun token fuori da api.github.com');
  } finally { process.env.MAAT_STUDIO_GH = 'off'; process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9'; await api.close(); }
});

test('errori gestiti: repository non trovato, GitHub irraggiungibile, remote non GitHub', async () => {
  const repo = fixture();
  const api = await fakeApi((req, res) => { res.writeHead(404); res.end('{"message":"Not Found"}'); });
  process.env.MAAT_STUDIO_GH_API = api.base;
  try { await assert.rejects(GI.listIssues(repo), /acme\/negozio non si trova su GitHub, o è privato/); }
  finally { await api.close(); }
  process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9'; // porta chiusa
  await assert.rejects(GI.listIssues(repo), /GitHub non risponde/);
  await assert.rejects(GI.listIssues(fixture('https://gitlab.com/acme/negozio.git')), /non ha un repository remoto su GitHub/);
  await assert.rejects(GI.listIssues(fixture(null)), /non ha un repository remoto su GitHub/);
});

test('la task da una Issue tiene il riferimento: Refs #N nel commit e nell\'unione', async () => {
  const repo = fixture();
  const i = { number: 7, title: 'Coupon una volta sola', body: 'Il coupon va usato una volta.', url: 'https://github.com/acme/negozio/issues/7' };
  const t = await A.createTask(repo, { request: GI.issueRequest(i), title: `#7 ${i.title}`, issue: i });
  assert.deepStrictEqual(t.issue, { number: 7, url: i.url });
  assert.match(t.request, /^Coupon una volta sola\n\nIl coupon va usato una volta\.\n\nGitHub issue #7 \(https:\/\/github\.com\/acme\/negozio\/issues\/7\)$/);
  fs.writeFileSync(path.join(t.worktree, 'b.txt'), 'b\n');
  await A.mergeTask(repo, t.id);
  assert.match(sh(repo, 'log', '-1', '--format=%B'), /^Maat: #7 Coupon una volta sola\n\nRefs #7/);
  assert.match(sh(repo, 'log', '-1', '--format=%B', 'HEAD^2'), /Refs #7/);
  // senza Issue nessun Refs
  const u = await A.createTask(repo, { request: 'Altro' });
  fs.writeFileSync(path.join(u.worktree, 'c.txt'), 'c\n');
  await A.mergeTask(repo, u.id);
  assert.doesNotMatch(sh(repo, 'log', '-1', '--format=%B'), /Refs/);
});

test('dal pannello: pulsante «Issue», scelta nella QuickPick, task con la modalità predefinita; errore senza crash', async () => {
  const repo = fixture();
  const gh = fakeGh(ISSUES);
  process.env.MAAT_STUDIO_GH = gh.file;
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(ROOT, 'agganci');
  const f = fakeVscode(repo, []);
  const picks = [];
  f.vscode.window.showQuickPick = async (items, o) => { picks.push({ items, o }); return items.find(x => (x.issue && x.issue.number === 7) || x.how === 'task'); };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const last = () => f.posted.filter(m => m.type === 'model').pop().data;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last().projects[0].sync.github, true, 'il pannello sa che il remote è GitHub');
    await f.send({ type: 'action', action: 'ghIssues', project: repo, arg: null });
    assert.strictEqual(picks.length, 2, 'Issue, poi task o specifica');
    assert.deepStrictEqual(picks[0].items.map(x => x.label), ['#7 Coupon una volta sola', '#9 Esporta CSV']);
    assert.strictEqual(picks[0].items[0].description, 'bug');
    assert.deepStrictEqual(picks[1].items.map(x => x.how), ['task', 'spec'], '«Task subito» è la prima scelta');
    assert.strictEqual(f.terminals.length, 1, 'la task parte');
    const t = last().projects[0].tasks.find(x => x.title === '#7 Coupon una volta sola');
    assert.ok(t, 'task creata: ' + last().projects[0].tasks.map(x => x.title).join(', '));
    assert.strictEqual(t.mode, 'free', 'modalità predefinita (nativa)');
    assert.match(f.terminals[0].creationOptions.shellArgs.join(' '), /GitHub issue #7/);

    // gh in errore e GitHub irraggiungibile: un avviso chiaro, nessuna eccezione, nessuna task
    process.env.MAAT_STUDIO_GH = fakeGh('x', 1).file;
    await f.send({ type: 'action', action: 'ghIssues', project: repo, arg: null });
    assert.ok(f.shown.some(m => /Issue di GitHub non disponibili per negozio\d+: GitHub non risponde/.test(m)), f.shown.join('\n'));
    assert.strictEqual(picks.length, 2);
    assert.strictEqual(f.terminals.length, 1);
  } finally {
    Module._load = orig;
    for (const s of subs) try { s.dispose(); } catch { /* niente */ }
    if (ext.deactivate) await ext.deactivate();
    process.env.MAAT_STUDIO_GH = 'off';
  }
});

// ---------- PR collegate ----------
// un gh finto che risponde secondo il percorso di `gh api`: timeline dell'Issue o pull del ramo
function routerGh(routes) {
  const dir = fs.mkdtempSync(path.join(ROOT, 'ghr-'));
  const file = path.join(dir, 'gh'), log = path.join(dir, 'args');
  let body = `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\ncase "$2" in\n`;
  for (const [i, [pat, json]] of routes.entries()) { fs.writeFileSync(path.join(dir, `r${i}.json`), json); body += `  *${pat}*) cat '${dir}/r${i}.json' ;;\n`; }
  body += '  *) exit 1 ;;\nesac\n';
  fs.writeFileSync(file, body, { mode: 0o755 });
  return { file, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
}
const TIMELINE = JSON.stringify([
  { event: 'labeled' },
  { event: 'cross-referenced', source: { issue: { number: 12, title: 'Coupon: una volta', state: 'closed', html_url: 'https://github.com/acme/negozio/pull/12', pull_request: { merged_at: '2026-12-01T10:00:00Z' } } } },
  { event: 'cross-referenced', source: { issue: { number: 8, title: 'Un\'altra Issue', state: 'open', html_url: 'https://github.com/acme/negozio/issues/8' } } }, // non è una PR
  { event: 'cross-referenced', source: { issue: { number: 15, title: 'Bozza', state: 'open', html_url: 'https://github.com/acme/negozio/pull/15', pull_request: { merged_at: null } } } },
]);

test('PR collegate con gh: timeline dell\'Issue e, se il ramo è pubblicato, le PR di quel ramo', async () => {
  const repo = fixture();
  const gh = routerGh([['/timeline', TIMELINE], ['/pulls', JSON.stringify([{ number: 15, title: 'Bozza', state: 'open', html_url: 'https://github.com/acme/negozio/pull/15', merged_at: null }, { number: 21, title: 'Dal ramo', state: 'open', html_url: 'https://github.com/acme/negozio/pull/21', merged_at: null }])]]);
  process.env.MAAT_STUDIO_GH = gh.file;
  try {
    // ramo non pubblicato: solo la timeline
    let r = await GI.linkedPulls(repo, { issue: 7, branch: 'maat/coupon' });
    assert.strictEqual(r.via, 'gh');
    assert.strictEqual(r.published, false);
    assert.deepStrictEqual(r.prs.map(p => [p.number, p.state, p.how]), [[15, 'open', 'issue'], [12, 'merged', 'issue']]);
    assert.deepStrictEqual(gh.calls(), ['api repos/acme/negozio/issues/7/timeline?per_page=100']);
    // ramo pubblicato sul remote: anche le PR con quel ramo come head, senza doppioni
    sh(repo, 'update-ref', 'refs/remotes/origin/maat/coupon', 'HEAD');
    r = await GI.linkedPulls(repo, { issue: 7, branch: 'maat/coupon' });
    assert.strictEqual(r.published, true);
    assert.deepStrictEqual(r.prs.map(p => [p.number, p.how]), [[21, 'branch'], [15, 'issue'], [12, 'issue']]);
    assert.strictEqual(gh.calls().pop(), 'api repos/acme/negozio/pulls?state=all&head=acme%3Amaat%2Fcoupon');
  } finally { process.env.MAAT_STUDIO_GH = 'off'; }
});

test('PR collegate dall\'API quando gh non c\'è; errori con un messaggio chiaro', async () => {
  const repo = fixture();
  sh(repo, 'update-ref', 'refs/remotes/origin/maat/csv', 'HEAD');
  const api = await fakeApi((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url.includes('/timeline')) res.end(TIMELINE);
    else res.end(JSON.stringify([{ number: 30, title: 'CSV', state: 'closed', html_url: 'https://github.com/acme/negozio/pull/30', merged_at: null }]));
  });
  process.env.MAAT_STUDIO_GH_API = api.base;
  try {
    const r = await GI.linkedPulls(repo, { issue: 9, branch: 'maat/csv' });
    assert.strictEqual(r.via, 'api');
    assert.deepStrictEqual(r.prs.map(p => [p.number, p.state]), [[30, 'closed'], [15, 'open'], [12, 'merged']]);
    assert.deepStrictEqual(api.reqs.map(x => x.url), ['/repos/acme/negozio/issues/9/timeline?per_page=100', '/repos/acme/negozio/pulls?state=all&head=acme%3Amaat%2Fcsv']);
    assert.ok(api.reqs.every(x => x.headers.authorization === undefined), 'nessun token fuori da api.github.com');
  } finally { await api.close(); }
  const api404 = await fakeApi((req, res) => { res.writeHead(404); res.end('{}'); });
  process.env.MAAT_STUDIO_GH_API = api404.base;
  try { await assert.rejects(GI.linkedPulls(repo, { issue: 9 }), /acme\/negozio non si trova su GitHub/); }
  finally { await api404.close(); process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9'; }
  await assert.rejects(GI.linkedPulls(repo, { issue: 9 }), /GitHub non risponde/);
});

test('dal pannello: Issue → specifica → task con il riferimento; PR collegate a richiesta, link aperti fuori', async () => {
  const repo = fixture();
  process.env.MAAT_STUDIO_GH = fakeGh(ISSUES).file;
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(ROOT, 'agganci');
  const f = fakeVscode(repo, []);
  f.vscode.window.showQuickPick = async items => items.find(x => (x.issue && x.issue.number === 7) || x.how === 'spec');
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const lastMsg = () => f.posted.filter(m => m.type === 'model').pop();
  const S = require('../lib/studio');
  let api;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'ghIssues', project: repo, arg: null });
    assert.strictEqual(f.terminals.length, 0, 'nessuna task: prima la specifica');
    const d = lastMsg().data.projects[0].drafts.find(x => x.issue);
    assert.ok(d, 'bozza creata con l\'Issue');
    assert.deepStrictEqual(d.issue, { number: 7, url: 'https://github.com/acme/negozio/issues/7' });
    assert.strictEqual(d.st, 'draft');
    assert.strictEqual(d.fields.title, '#7 Coupon una volta sola');
    assert.match(d.free, /Il coupon va usato una volta\.\n\nGitHub issue #7/);
    assert.strictEqual(lastMsg().select.draft, d.id, 'il pannello apre la bozza');

    // la specifica è pronta (scritta da Claude): la bozza diventa una task, che eredita l'Issue
    const dir = S.draftWorkDir(repo, d.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'spec.md'), '# Coupon monouso\n\nIl secondo uso dice «già usato».\n');
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'draftToTask', project: repo, arg: { id: d.id, mode: 'free' } });
    const t = lastMsg().data.projects[0].tasks.find(x => x.title === 'Coupon monouso');
    assert.ok(t, 'task dalla bozza');
    assert.deepStrictEqual(t.issue, { number: 7, url: 'https://github.com/acme/negozio/issues/7' });
    fs.writeFileSync(path.join(t.worktree, 'b.txt'), 'b\n');
    await A.mergeTask(repo, t.id);
    assert.match(sh(repo, 'log', '-1', '--format=%B'), /Refs #7/, 'Refs #N all\'unione');

    // una bozza con l'Issue avviata come task dallo Studio: il pannello non rimanda l'Issue, resta lo stesso
    const d2 = await S.saveDraft(repo, { kind: 'free', fields: { title: '#9 Esporta CSV' }, free: 'Esporta CSV', issue: { number: 9, url: 'https://github.com/acme/negozio/issues/9' } });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'specStart', project: repo, arg: { draft: { id: d2.id, kind: 'free', fields: { title: '#9 Esporta CSV' }, free: 'Esporta CSV' }, how: 'task', mode: 'free' } });
    const t2 = lastMsg().data.projects[0].tasks.find(x => x.draftId === d2.id);
    assert.ok(t2, 'task dallo Studio');
    assert.deepStrictEqual(t2.issue, { number: 9, url: 'https://github.com/acme/negozio/issues/9' });

    // PR collegate: solo col clic, poi nel modello; un secondo clic entro un minuto non richiede
    process.env.MAAT_STUDIO_GH = 'off';
    api = await fakeApi((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(TIMELINE); });
    process.env.MAAT_STUDIO_GH_API = api.base;
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(api.reqs.length, 0, 'nessuna richiesta a GitHub per aggiornare il pannello');
    await f.send({ type: 'action', action: 'ghLinks', project: repo, arg: { kind: 'task', id: t2.id } });
    const g = lastMsg().data.projects[0].tasks.find(x => x.id === t2.id).gh;
    assert.deepStrictEqual(g.prs.map(p => [p.number, p.state]), [[15, 'open'], [12, 'merged']]);
    await f.send({ type: 'action', action: 'ghLinks', project: repo, arg: { kind: 'task', id: t2.id } });
    assert.strictEqual(api.reqs.length, 1, 'cache breve');
    // anche per la bozza; e un errore resta un messaggio nel pannello, senza eccezioni
    await api.close(); api = null;
    await f.send({ type: 'action', action: 'ghLinks', project: repo, arg: { kind: 'draft', id: d2.id } });
    const gd = lastMsg().data.projects[0].drafts.find(x => x.id === d2.id).gh;
    assert.match(gd.error, /GitHub non risponde/);
    // link: solo verso github.com
    await f.send({ type: 'action', action: 'openGh', project: repo, arg: { url: 'https://github.com/acme/negozio/pull/12' } });
    await f.send({ type: 'action', action: 'openGh', project: repo, arg: { url: 'file:///etc/passwd' } });
    assert.deepStrictEqual(f.executed.filter(x => x[0] === 'openExternal').map(x => x[1]), ['https://github.com/acme/negozio/pull/12']);
  } finally {
    Module._load = orig;
    for (const s of subs) try { s.dispose(); } catch { /* niente */ }
    if (ext.deactivate) await ext.deactivate();
    if (api) await api.close();
    process.env.MAAT_STUDIO_GH = 'off'; process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9';
  }
});
