'use strict';
require('./lang-it');
// «Apri la pull request»: invio del ramo a un remote locale (bare), forma della richiesta all'API (base, head, titolo,
// corpo, bozza) contro una finta, riuso di una PR già aperta, errori con il loro rimedio, il token mai nei messaggi o
// nel registro, la conferma e «non chiedere più per questo progetto». Mai la rete: la funzione di rete è finta, o un
// server HTTP locale al posto di api.github.com.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-pr-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT, 'projects');
process.env.MAAT_STUDIO_GH = 'off';
process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9'; // mai api.github.com
delete process.env.MAAT_STUDIO_GH_TOKEN;
const PR = require('../lib/pr');
const S = require('../lib/studio');
const { fakeVscode } = require('./helpers');

const TOKEN = 'ghp_FINTOfinto1234567890abcdef';
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
let n = 0;
// Un progetto con il remote «origin» su GitHub, che in invio va a un repository bare locale (pushInsteadOf), e la
// task in un worktree sul ramo maat/coupon con un commit.
function fixture({ remote = 'https://github.com/acme/negozio.git', bare = true } = {}) {
  const dir = path.join(ROOT, `p${++n}`);
  const repo = path.join(dir, 'negozio');
  fs.mkdirSync(repo, { recursive: true });
  sh(dir, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const bareDir = path.join(dir, 'remote.git');
  if (bare) sh(dir, 'init', '-q', '--bare', bareDir);
  if (remote) sh(repo, 'remote', 'add', 'origin', remote);
  if (remote && bare) sh(repo, 'config', `url.${bareDir}.pushInsteadOf`, remote);
  const wt = path.join(dir, 'wt');
  sh(repo, 'worktree', 'add', '-q', '-b', 'maat/coupon', wt, 'main');
  fs.writeFileSync(path.join(wt, 'coupon.js'), 'module.exports = 1;\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'coupon');
  const t = { id: `k${n}`, title: 'Coupon', branch: 'maat/coupon', base: 'main', worktree: wt, request: 'Aggiungi i coupon', issue: { number: 7 } };
  const remoteHead = () => { try { return execFileSync('git', ['rev-parse', '--verify', '--quiet', 'refs/heads/maat/coupon'], { cwd: bareDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
  return { dir, repo, wt, bareDir, t, remoteHead };
}
const prJson = (num, o = {}) => ({ number: num, html_url: `https://github.com/acme/negozio/pull/${num}`, title: 'Coupon', state: 'open', draft: false, head: { ref: 'maat/coupon' }, ...o });
// La funzione di rete finta: registra le chiamate e risponde con route(method, url, body).
function mock(route) {
  const calls = [];
  return { calls, request: async (method, url, o = {}) => { calls.push({ method, url, headers: o.headers, body: o.body }); return route(method, url, o.body, calls.length); } };
}
const deps = (m, extra = {}) => { const logs = []; return { logs, d: { request: m.request, token: async () => TOKEN, log: s => logs.push(s), ...extra } }; };

test('invia il ramo al remote e apre la PR: base, head, titolo, corpo con Refs #n, bozza, token solo nell\'intestazione', async () => {
  const fx = fixture();
  const m = mock((method) => method === 'GET' ? { status: 200, json: [] } : { status: 201, json: prJson(12, { draft: true }) });
  const { d, logs } = deps(m);
  const r = await PR.openPullRequest(fx.repo, fx.t, { draft: true, body: '## Coupon\n\nAggiunti i coupon.' }, d);
  assert.strictEqual(fx.remoteHead(), sh(fx.wt, 'rev-parse', 'HEAD'), 'il ramo è arrivato al remote');
  assert.strictEqual(sh(fx.wt, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/maat/coupon', 'con il suo upstream');
  assert.strictEqual(m.calls.length, 2);
  assert.strictEqual(m.calls[0].method, 'GET');
  assert.strictEqual(m.calls[0].url, 'http://127.0.0.1:9/repos/acme/negozio/pulls?state=open&head=acme%3Amaat%2Fcoupon&per_page=10', 'prima si cerca una PR già aperta');
  assert.strictEqual(m.calls[1].method, 'POST');
  assert.strictEqual(m.calls[1].url, 'http://127.0.0.1:9/repos/acme/negozio/pulls');
  assert.deepStrictEqual(m.calls[1].body, { title: 'Coupon', head: 'maat/coupon', base: 'main', body: '## Coupon\n\nAggiunti i coupon.\n\nRefs #7\n', draft: true, maintainer_can_modify: true });
  assert.strictEqual(m.calls[1].headers.Authorization, `Bearer ${TOKEN}`);
  assert.strictEqual(m.calls[1].headers.Accept, 'application/vnd.github+json');
  assert.deepStrictEqual([r.reused, r.pr.number, r.pr.url, r.pr.draft], [false, 12, 'https://github.com/acme/negozio/pull/12', true]);
  assert.ok(logs.length && logs.every(l => !l.includes(TOKEN)), 'il registro non contiene il token');
  assert.strictEqual(PR.prBody('Testo\n\nRefs #7', { number: 7 }), 'Testo\n\nRefs #7\n', 'Refs già presente: una volta sola');
  assert.strictEqual(PR.prBody('Testo', null), 'Testo\n', 'senza Issue: niente Refs');
});

test('PR già aperta per il ramo: si riusa, nessun doppione; anche se GitHub risponde «already exists»', async () => {
  const fx = fixture();
  const m = mock(() => ({ status: 200, json: [prJson(5)] }));
  const r = await PR.openPullRequest(fx.repo, fx.t, { body: 'x' }, deps(m).d);
  assert.deepStrictEqual([r.reused, r.pr.number], [true, 5]);
  assert.deepStrictEqual(m.calls.map(c => c.method), ['GET'], 'nessuna POST');
  assert.ok(fx.remoteHead(), 'il ramo è stato inviato comunque: la PR ha le ultime modifiche');
  // un'altra finestra l'ha appena aperta: 422, si ritrova quella
  const fx2 = fixture();
  const m2 = mock((method, url, body, i) => i === 1 ? { status: 200, json: [] } : method === 'POST' ? { status: 422, json: { message: 'Validation Failed', errors: [{ resource: 'PullRequest', code: 'custom', message: 'A pull request already exists for acme:maat/coupon.' }] } } : { status: 200, json: [prJson(9)] });
  const r2 = await PR.openPullRequest(fx2.repo, fx2.t, { body: 'x' }, deps(m2).d);
  assert.deepStrictEqual([r2.reused, r2.pr.number], [true, 9]);
  assert.deepStrictEqual(m2.calls.map(c => c.method), ['GET', 'POST', 'GET']);
});

test('errori dell\'API con il rimedio: 401, 403, limite, 404, 422 (niente da proporre, base assente, altro), 500, rete; token mai nei messaggi', async () => {
  const cases = [
    [{ status: 401, json: { message: `Bad credentials ${TOKEN}` } }, 'auth', /GitHub ha rifiutato le credenziali\. Rinnova l'accesso \(gh auth login/],
    [{ status: 403, json: { message: 'Resource not accessible by integration' } }, 'forbidden', /nega il permesso di aprire pull request su acme\/negozio\. Serve un accesso con il permesso di scrittura/],
    [{ status: 403, json: { message: 'rate' }, headers: { 'x-ratelimit-remaining': '0' } }, 'rate', /Limite di richieste a GitHub raggiunto/],
    [{ status: 404, json: { message: 'Not Found' } }, 'not-found', /acme\/negozio non si trova su GitHub, o le credenziali non lo vedono/],
    [{ status: 422, json: { message: 'Validation Failed', errors: [{ message: 'No commits between main and maat/coupon' }] } }, 'empty', /Nessuna differenza fra il ramo della task e main/],
    [{ status: 422, json: { message: 'Validation Failed', errors: [{ resource: 'PullRequest', field: 'base', code: 'invalid', message: 'base invalid' }] } }, 'base', /Il ramo di partenza «main» non esiste su GitHub\. Invialo prima/],
    [{ status: 422, json: { message: 'Validation Failed', errors: [{ message: `strano ${TOKEN}` }] } }, 'invalid', /GitHub non accetta la pull request: Validation Failed · strano \*\*\*/],
    [{ status: 500, json: null }, 'unexpected', /Risposta inattesa da GitHub \(stato 500\)/],
  ];
  for (const [resp, code, re] of cases) {
    const fx = fixture();
    const m = mock(method => method === 'GET' ? { status: 200, json: [] } : resp);
    const { d, logs } = deps(m);
    const e = await PR.openPullRequest(fx.repo, fx.t, { body: 'x' }, d).then(() => null, x => x);
    assert.ok(e instanceof PR.PrError, `${code}: ${e && e.stack}`);
    assert.strictEqual(e.code, code);
    assert.match(e.message, re);
    assert.ok(!e.message.includes(TOKEN) && !logs.some(l => l.includes(TOKEN)), `${code}: token nel messaggio`);
  }
  // GET in errore: lo stesso trattamento
  const fx = fixture();
  const e1 = await PR.openPullRequest(fx.repo, fx.t, {}, deps(mock(() => ({ status: 401, json: {} }))).d).then(() => null, x => x);
  assert.strictEqual(e1.code, 'auth');
  // la rete cade, con il token nel testo dell'errore: il messaggio non lo riporta
  const e2 = await PR.openPullRequest(fx.repo, fx.t, {}, deps({ request: async () => { throw new Error(`connect ECONNREFUSED Bearer ${TOKEN}`); } }).d).then(() => null, x => x);
  assert.strictEqual(e2.code, 'network');
  assert.match(e2.message, /GitHub non risponde \(connect ECONNREFUSED Bearer \*\*\*\)/);
  assert.ok(!e2.message.includes(TOKEN));
  // un token che non ha la forma ghp_…: lo toglie lo stesso, perché si conosce
  const OTHER = 'segreto-finto-0123456789';
  const od = { request: async (method) => method === 'GET' ? { status: 200, json: [] } : { status: 422, json: { message: `x ${OTHER}` } }, token: async () => OTHER, log: () => {} };
  const e3 = await PR.openPullRequest(fx.repo, fx.t, {}, od).then(() => null, x => x);
  assert.ok(e3 && !e3.message.includes(OTHER), e3 && e3.message);
  const e4 = await PR.openPullRequest(fx.repo, fx.t, {}, { ...od, request: async () => { throw new Error(`rete giù ${OTHER}`); } }).then(() => null, x => x);
  assert.match(e4.message, /rete giù \*\*\*/);
});

test('remote assente, non GitHub, senza credenziali: errore chiaro e nessun invio; ramo protetto rifiutato dal remote', async () => {
  const none = fixture({ remote: null });
  const m = mock(() => ({ status: 200, json: [] }));
  let e = await PR.openPullRequest(none.repo, none.t, {}, deps(m).d).then(() => null, x => x);
  assert.strictEqual(e.code, 'no-remote');
  assert.match(e.message, /Il progetto non ha un repository remoto\. Collegalo a GitHub/);
  const gl = fixture({ remote: 'https://gitlab.com/acme/negozio.git' });
  e = await PR.openPullRequest(gl.repo, gl.t, {}, deps(m).d).then(() => null, x => x);
  assert.strictEqual(e.code, 'not-github');
  assert.match(e.message, /non è su GitHub\. Le pull request si aprono solo su github\.com/);
  assert.strictEqual(gl.remoteHead(), null, 'niente inviato');
  const nt = fixture();
  e = await PR.openPullRequest(nt.repo, nt.t, {}, deps(m, { token: async () => null }).d).then(() => null, x => x);
  assert.strictEqual(e.code, 'no-credentials');
  assert.match(e.message, /Non trovo credenziali per GitHub\. Accedi con gh auth login/);
  assert.strictEqual(nt.remoteHead(), null, 'senza credenziali non si invia niente');
  assert.strictEqual(m.calls.length, 0, 'nessuna chiamata a GitHub');
  // il remote rifiuta: ramo protetto
  const pt = fixture();
  const hook = path.join(pt.bareDir, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho "error: GH006: Protected branch update failed for refs/heads/maat/coupon." >&2\nexit 1\n', { mode: 0o755 });
  e = await PR.openPullRequest(pt.repo, pt.t, {}, deps(m).d).then(() => null, x => x);
  assert.strictEqual(e && e.code, 'protected', e && e.message);
  assert.match(e.message, /il ramo è protetto/);
  assert.strictEqual(m.calls.length, 0, 'invio rifiutato: nessuna PR');
});

test('modifiche non ancora in un commit: salvate in un commit sul ramo prima dell\'invio', async () => {
  const fx = fixture();
  fs.writeFileSync(path.join(fx.wt, 'nuovo.js'), 'x\n');
  const m = mock(method => method === 'GET' ? { status: 200, json: [] } : { status: 201, json: prJson(3) });
  await PR.openPullRequest(fx.repo, fx.t, { commitDirty: true, body: 'x' }, deps(m).d);
  assert.strictEqual(sh(fx.wt, 'status', '--porcelain'), '');
  assert.match(sh(fx.bareDir, 'show', '--stat', '--format=%s%n%b', 'refs/heads/maat/coupon'), /^Coupon\nRichiesta: Aggiungi i coupon\n\nRefs #7[\s\S]*nuovo\.js/);
});

test('redact: credenziali nelle URL e token tolti dai testi', () => {
  assert.strictEqual(PR.redact('fatal: https://u:segreto@github.com/a/b.git'), 'fatal: https://***@github.com/a/b.git');
  assert.strictEqual(PR.redact(`x ${TOKEN} y`, TOKEN), 'x *** y');
  assert.strictEqual(PR.redact('token ghp_ABCDEFGHIJKLmnop1234 e github_pat_11AAAA_bbbbCCCC'), 'token *** e ***');
});

// ---------- conferma in VS Code ----------
function hostFx(m, answers) {
  const shown = [], opened = [], links = [], logs = [];
  class UserError extends Error {}
  const vscode = {
    window: {
      showWarningMessage: async (msg, o, ...b) => { shown.push({ msg, detail: o && o.detail, buttons: b }); return answers.shift(); },
      showInformationMessage: async (msg, ...b) => { shown.push({ msg, buttons: b, info: true }); return answers.shift(); },
    },
    env: { openExternal: async u => { opened.push(u.toString()); } },
    Uri: { parse: s => ({ toString: () => s }) },
  };
  const h = PR.host({ vscode, post: () => {}, busy: (x, fn) => fn(), refresh: async () => {}, out: { appendLine: l => logs.push(l) }, UserError, isDirty: async () => false, description: () => '## Coupon', setLinks: (repo, id, prs) => links.push({ repo, id, prs }), request: m.request, token: async () => TOKEN });
  return { h, shown, opened, links, logs, UserError };
}

test('conferma ogni volta (remote e ramo nominati, esce dal computer); bozza; «non chiedere più per questo progetto» e il ritorno indietro', async () => {
  const fx = fixture();
  const p = { repo: fx.repo, sync: {} };
  let num = 20;
  const m = mock(method => method === 'GET' ? { status: 200, json: [] } : { status: 201, json: prJson(++num) });
  const answers = [];
  const H = hostFx(m, answers);
  // annullata: niente invio, nessuna chiamata
  answers.push(undefined);
  assert.strictEqual(await H.h.open(p, fx.t), null);
  assert.strictEqual(fx.remoteHead(), null);
  assert.strictEqual(m.calls.length, 0);
  const ask = H.shown[0];
  assert.strictEqual(ask.msg, 'Aprire la pull request di «Coupon»?');
  assert.match(ask.detail, /Invio il ramo maat\/coupon al remote «origin» \(acme\/negozio su GitHub\) e apro una pull request verso main/);
  assert.match(ask.detail, /Esce da questo computer/);
  assert.deepStrictEqual(ask.buttons, ['Apri la pull request', 'Apri come bozza', 'Apri e non chiedere più per questo progetto']);
  // come bozza
  answers.push('Apri come bozza');
  const r = await H.h.open(p, fx.t);
  assert.strictEqual(m.calls.find(c => c.method === 'POST').body.draft, true);
  assert.strictEqual(r.pr.number, 21);
  assert.deepStrictEqual(H.opened, ['https://github.com/acme/negozio/pull/21'], 'aperta nel browser');
  assert.deepStrictEqual(H.links.pop().prs, [{ number: 21, title: 'Coupon', url: 'https://github.com/acme/negozio/pull/21', state: 'open', how: 'branch' }], 'il link nella task');
  assert.strictEqual((await PR.lastPr(fx.repo, fx.t.id)).number, 21, 'ricordata per il pannello');
  assert.strictEqual((await S.loadSettings(fx.repo)).prNoConfirm, undefined, 'senza la casella si chiede ancora');
  // «non chiedere più»: salvato per il progetto, la volta dopo nessuna domanda
  const fy = fixture();
  const q = { repo: fy.repo, sync: {} };
  const before = H.shown.length;
  answers.push('Apri e non chiedere più per questo progetto');
  await H.h.open(q, fy.t);
  assert.strictEqual((await S.loadSettings(fy.repo)).prNoConfirm, true);
  assert.strictEqual(m.calls.filter(c => c.method === 'POST').pop().body.draft, false);
  const nAsk = H.shown.filter(s => !s.info).length;
  answers.push('Chiedi di nuovo la prossima volta');
  await H.h.open(q, fy.t);
  assert.strictEqual(H.shown.filter(s => !s.info).length, nAsk, 'nessuna conferma questa volta');
  const info = H.shown.filter(s => s.info).pop();
  assert.match(info.msg, /Aperta senza chiedere, come scelto per questo progetto/);
  assert.deepStrictEqual(info.buttons, ['Chiedi di nuovo la prossima volta']);
  for (let i = 0; i < 50 && (await S.loadSettings(fy.repo)).prNoConfirm; i++) await new Promise(res => setTimeout(res, 20));
  assert.strictEqual((await S.loadSettings(fy.repo)).prNoConfirm, undefined, 'si torna a chiedere');
  assert.strictEqual((await S.loadSettings(fx.repo)).prNoConfirm, undefined, 'la scelta vale solo per il suo progetto');
  assert.ok(H.shown.length > before);
  // il token non compare mai: né nelle domande, né nel registro
  assert.ok(!JSON.stringify(H.shown).includes(TOKEN) && !H.logs.some(l => l.includes(TOKEN)));
  // un errore previsto diventa un avviso (UserError) con il rimedio; una task unita non apre niente
  const fz = fixture();
  const bad = hostFx(mock(() => ({ status: 401, json: {} })), ['Apri la pull request']);
  const e = await bad.h.open({ repo: fz.repo, sync: {} }, fz.t).then(() => null, x => x);
  assert.ok(e instanceof bad.UserError);
  assert.match(e.message, /GitHub ha rifiutato le credenziali/);
  const e2 = await bad.h.open({ repo: fz.repo, sync: {} }, { ...fz.t, st: 'merged' }).then(() => null, x => x);
  assert.match(e2.message, /è già unita/);
});

// ---------- dal pannello, con il VS Code finto e un GitHub finto locale ----------
test('pannello: «Apri la pull request» invia il ramo, apre la PR sul GitHub finto, mostra il link e lo apre nel browser', async () => {
  const fx = fixture();
  const reqs = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
      reqs.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: b ? JSON.parse(b) : null });
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(req.method === 'POST' ? prJson(31, { title: 'Sconti' }) : []));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  process.env.MAAT_STUDIO_GH_API = `http://127.0.0.1:${srv.address().port}`;
  process.env.MAAT_STUDIO_GH_TOKEN = TOKEN;
  const answers = [];
  const f = fakeVscode(fx.repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  try {
    ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'createTask', project: fx.repo, arg: { request: 'Sconti', mode: 'change', start: 'go' } });
    const model = () => f.posted.filter(x => x.type === 'model').pop().data;
    const t0 = model().projects[0].tasks.find(x => x.title === 'Sconti');
    fs.writeFileSync(path.join(t0.worktree, 'sconti.js'), 'x\n');
    await f.vscode._cmds['maatStudio.refresh']();
    answers.push({ match: /^Aprire la pull request di «Sconti»\?$/, reply: 'Apri la pull request' });
    await f.send({ type: 'action', action: 'openPr', project: fx.repo, id: t0.id });
    assert.deepStrictEqual(reqs.map(r => r.method), ['GET', 'POST'], f.shown.join('\n'));
    assert.strictEqual(reqs[1].auth, `Bearer ${TOKEN}`);
    assert.deepStrictEqual([reqs[1].body.title, reqs[1].body.head, reqs[1].body.base, reqs[1].body.draft], ['Sconti', t0.branch, 'main', false]);
    assert.match(reqs[1].body.body, /^## Sconti\n/, 'il corpo è la descrizione di Maat Studio');
    assert.match(reqs[1].body.body, /sconti\.js/);
    assert.ok(sh(fx.bareDir, 'rev-parse', '--verify', `refs/heads/${t0.branch}`), 'ramo inviato al remote');
    assert.ok(f.executed.some(x => x[0] === 'openExternal' && x[1] === 'https://github.com/acme/negozio/pull/31'), 'aperta nel browser');
    const t1 = model().projects[0].tasks.find(x => x.id === t0.id);
    assert.strictEqual(t1.gh.prs[0].number, 31, 'il link nella task');
    assert.strictEqual(t1.pr.number, 31);
    assert.ok(f.posted.some(x => x.type === 'toast' && x.text === 'Pull request #31 aperta.'));
    assert.ok(!JSON.stringify(f.shown).includes(TOKEN) && !JSON.stringify(f.posted).includes(TOKEN), 'il token non si vede mai');
    // remote non GitHub: un avviso con il rimedio, niente invio
    sh(fx.repo, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/negozio.git');
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'openPr', project: fx.repo, id: t0.id });
    assert.ok(f.shown.some(s => /non è su GitHub/.test(s)), f.shown.join('\n'));
    assert.strictEqual(reqs.length, 2);
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    process.env.MAAT_STUDIO_GH_API = 'http://127.0.0.1:9'; delete process.env.MAAT_STUDIO_GH_TOKEN;
    await new Promise(r => srv.close(r));
  }
});
