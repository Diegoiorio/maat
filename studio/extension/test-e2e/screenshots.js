'use strict';
// Pages of the REAL panel with neutral sample data, for the README screenshots and the walkthrough images.
//   node test-e2e/screenshots.js --work <dir> --lang it|en [--win-paths]
// Builds a small sample project («shop-demo») with the real lib/ code in temporary repositories under <dir>, takes the
// panel HTML from the real html() of extension.js (as test-e2e/panel-page.js does), and writes <dir>/<lang>/<shot>.html,
// one page per screenshot, plus <dir>/<lang>/shots.json (name → page). A browser then captures each page (Edge or
// Chrome headless with --screenshot). --win-paths: file:// URLs for a Windows browser when this Node runs inside WSL.
// Nothing is read from or written to the real ~/.claude or ~/.codex: the fake HOME lives under <dir>.
const fs = require('fs');
const path = require('path');
const Module = require('module');

const EXT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
if (!opt('--work')) { console.error('usage: node test-e2e/screenshots.js --work <dir> --lang it|en [--win-paths]'); process.exit(2); }
const WORK = path.resolve(opt('--work'));
const LANG = opt('--lang', 'en') === 'it' ? 'it' : 'en';
const OUT = path.join(WORK, LANG);
const fileUrl = p => {
  let x = path.resolve(p);
  if (args.includes('--win-paths')) { const m = /^\/mnt\/([a-z])\/(.*)$/.exec(x); if (m) x = `${m[1].toUpperCase()}:/${m[2]}`; }
  return 'file://' + encodeURI(x.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/'));
};
const mediaUrl = rel => fileUrl(path.join(EXT, 'media', rel));

const FHOME = path.join(WORK, 'home');
process.env.CLAUDE_CONFIG_DIR = path.join(FHOME, '.claude');
process.env.CODEX_HOME = path.join(FHOME, '.codex');
process.env.MAAT_STUDIO_CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR;
process.env.GIT_CONFIG_GLOBAL = path.join(FHOME, '.gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.MAAT_STUDIO_NO_PATH_PROBE = '1';
process.env.MAAT_STUDIO_BROWSER = '';
delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS; delete process.env.MAAT_STUDIO_CODEX_SESSIONS;

const SC = require('./lib/scenario');
const TR = require('./lib/transcripts');
const I = require('../media/i18n');
I.setLang(LANG);
const M = require('../lib/model');
const A = require('../lib/actions');
const S = require('../lib/studio');
const G = require('../lib/git');
const E = require('../lib/env');

const T = (it, en) => (LANG === 'it' ? it : en);
const MIN = 60000;
// the default webview styles, the same text test-e2e/panel-page.js adds
const WEBVIEW_DEFAULT_CSS = (/const WEBVIEW_DEFAULT_CSS = `([\s\S]*?)`;/.exec(fs.readFileSync(path.join(__dirname, 'panel-page.js'), 'utf8')) || [])[1] || '';

async function realHtml(repo) {
  const { fakeVscode } = require('../test/helpers');
  const f = fakeVscode(repo, []);
  let webview = null;
  f.vscode.window.createWebviewPanel = () => {
    webview = { cspSource: 'file:', asWebviewUri: u => ({ toString: () => mediaUrl(path.relative(path.join(EXT, 'media'), u.fsPath).split(path.sep).join('/')) }), postMessage: async () => true, onDidReceiveMessage: () => ({ dispose() {} }), html: '' };
    return { webview, onDidDispose: () => ({ dispose() {} }), reveal() {} };
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  try {
    const ext = require('../extension.js');
    const subs = [];
    ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(EXT), globalState: { get: (k, d) => d, update: async () => {} } });
    await f.vscode._cmds['maatStudio.open']();
    for (const s of subs) { try { s.dispose(); } catch { /* già chiuso */ } }
  } finally { Module._load = orig; }
  if (!webview || !webview.html) throw new Error('html() produced nothing');
  I.setLang(LANG); // activate() sets the language from the fake VS Code
  return webview.html.replace(/<html lang="[a-z]+"/, `<html lang="${LANG}"`);
}

// A task brought to a state: files and commit in its worktree, a short transcript, the status Maat writes.
async function shape(repo, t, i, o) {
  const wt = t.worktree;
  const sid = `5a1e0000-0000-4c4c-8888-${String(100000000000 + i)}`;
  const tr = TR.claude(wt, sid);
  const t0 = Date.now() - o.ago * MIN;
  tr.user(`/maat:change ${t.request}`, t0);
  fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.maat', 'studio', 'session.json'), JSON.stringify({ session_id: sid, transcript_path: tr.file }));
  for (const [f, s] of Object.entries(o.files || {})) { SC.write(wt, f, s); tr.tool('Write', { file_path: path.join(wt, f) }, t0 + MIN); }
  if (o.commit) { SC.git(wt, 'add', '-A', '--', ...Object.keys(o.files)); SC.git(wt, 'commit', '-q', '-m', t.title); }
  if (o.say) tr.say(o.say, Date.now() - 20000);
  A.writeStatus(wt, o.status);
  // the runs are of the code as it is now (same content tree), so they are not «to redo»
  const tree = await G.contentTree(wt).catch(() => null);
  for (const r of o.runs || []) await S.saveTestRun(repo, t.id, { code: r.ok ? 0 : 1, ms: 6200, command: 'npm test', suite: S.DEFAULT_SUITE, config: S.suiteKey({ name: S.DEFAULT_SUITE, command: 'npm test' }), tree, treeAfter: tree, artifacts: [], sourceChanged: [], ...r });
}

async function build() {
  SC.fakeHome(FHOME);
  const repo = SC.initRepo(path.join(WORK, `repos-${LANG}`), 'shop-demo', {
    'src/cart/total.js': "'use strict';\nexports.total = items => items.reduce((s, x) => s + x.price, 0);\n",
    'src/orders/list.js': "'use strict';\nexports.list = () => [];\n",
    'src/checkout/pay.js': "'use strict';\nexports.pay = () => true;\n",
  });
  await S.saveSettings(repo, { testCommand: 'npm test' });
  const alive = new Set();
  const mk = async (title, extra = {}) => { const t = await A.createTask(repo, { request: title, mode: 'change', title, depth: 'medium', ...extra }); return t; };
  const tDisc = await mk(T('Sconti sul carrello', 'Cart discounts'));
  const tCsv = await mk(T('Esporta gli ordini in CSV', 'Export orders to CSV'));
  const tPay = await mk(T('Pagamento con PayPal', 'PayPal checkout'));
  const tVat = await mk(T('Totale con IVA', 'Cart total with VAT'));
  const tMail = await mk(T('Promemoria via e-mail', 'Email reminders'));
  const ok = (passed, ago) => ({ ok: true, passed, failed: 0, at: Date.now() - ago * MIN, tail: `# tests ${passed}\n# pass ${passed}\n# fail 0` });
  const ko = (passed, failed, ago, name) => ({ ok: false, passed, failed, at: Date.now() - ago * MIN, tail: `not ok 1 - ${name}\n# tests ${passed + failed}\n# pass ${passed}\n# fail ${failed}` });

  await shape(repo, tDisc, 1, { ago: 50, commit: true,
    files: { 'src/cart/discount.js': "'use strict';\nexports.apply = (t, pct) => Math.round(t * (100 - pct)) / 100;\n", 'test/discount.test.js': "'use strict';\n" },
    say: T('Test verdi dopo due giri di correzione. Pronta da unire.', 'Tests green after two fix rounds. Ready to merge.'),
    runs: [ko(12, 2, 30, T('applica lo sconto del 10%', 'applies the 10% discount')), ko(13, 1, 20, T('arrotonda al centesimo', 'rounds to the cent')), ok(14, 8)],
    status: { step: 'done', state: 'done', note: T('Fatta', 'Done'), summary: T('Sconto in percentuale nel carrello, arrotondato al centesimo. 14 test verdi.', 'Percentage discount in the cart, rounded to the cent. 14 tests green.'), tests: { passed: 14, failed: 0 } } });
  await shape(repo, tCsv, 2, { ago: 35, commit: true,
    files: { 'src/orders/csv.js': "'use strict';\nexports.toCsv = rows => rows.map(r => r.join(';')).join('\\n');\n" },
    runs: [ok(9, 12)], say: T('9 test verdi. Passo alla revisione indipendente.', '9 tests green. Moving on to the independent review.'),
    status: { step: 'review', state: 'running', note: T('Revisione indipendente', 'Independent review'), now: T('Il revisore legge csv.js', 'The reviewer is reading csv.js'), progress: 70, tests: { passed: 9, failed: 0 } } });
  await shape(repo, tPay, 3, { ago: 25,
    status: { step: 'plan', state: 'waiting', delicate: T('pagamenti', 'payments'), note: T('Piano scritto: due scelte prima del codice', 'Plan written: two choices before the code'),
      questions: [
        { id: 'refund', text: T('Gestiamo anche i rimborsi parziali o solo il pagamento?', 'Do we also handle partial refunds, or only the payment?'), why: T('I rimborsi toccano anche la pagina ordini.', 'Refunds also touch the orders page.'), options: [{ label: T('Solo il pagamento', 'Payment only'), recommended: true }, { label: T('Pagamento e rimborsi', 'Payment and refunds') }] },
        { id: 'fail', text: T('Se il pagamento non va a buon fine, l\'ordine resta in sospeso o si annulla?', 'If the payment fails, does the order stay pending or get cancelled?'), options: [{ label: T('In sospeso per 30 minuti', 'Pending for 30 minutes'), recommended: true }, { label: T('Annullato subito', 'Cancelled at once') }] },
      ] } });
  await shape(repo, tVat, 4, { ago: 15, say: T('Per i test serve vitest: chiedo il permesso di installarlo.', 'The tests need vitest: asking permission to install it.'),
    files: { 'src/cart/total.js': "'use strict';\nexports.total = items => Math.round(items.reduce((s, x) => s + x.price, 0) * 122) / 100;\n" },
    status: { step: 'code', state: 'running', note: T('Codice e test', 'Code and tests'), now: T('Installa la libreria dei test', 'Installing the test library'), todo: [{ text: T('Aliquota da configurazione', 'Rate from the settings'), done: true }, { text: T('Test', 'Tests'), done: false }] } });
  await shape(repo, tMail, 5, { ago: 10, commit: true,
    files: { 'src/mail/reminder.js': "'use strict';\nexports.send = () => true;\n" },
    runs: [ok(11, 4)], say: T('Test verdi. Avvio l\'app per la prova reale.', 'Tests green. Starting the app for the real-world check.'),
    status: { step: 'try', state: 'running', note: T('Prova reale', 'Real-world check'), now: T('Apre l\'app e invia un promemoria di prova', 'Opening the app and sending a test reminder'), preview: 'http://localhost:5173', tests: { passed: 11, failed: 0 } } });
  for (const t of [tDisc, tCsv, tPay, tVat, tMail]) alive.add(t.id);

  const d1 = await S.saveDraft(repo, { kind: 'guided', fields: { title: T('Notifiche push', 'Push notifications'), goal: T('Avvisare i clienti quando l\'ordine parte', 'Tell customers when their order ships') }, session: true, how: 'questions', started: Date.now() - 20 * MIN, depth: 'medium' });
  const dir1 = S.draftWorkDir(repo, d1.id); fs.mkdirSync(dir1, { recursive: true });
  S.writeJson(path.join(dir1, 'status.json'), { step: 'questions', state: 'waiting', note: T('Due domande', 'Two questions'), questions: [{ id: 'q1', text: T('Solo app o anche e-mail?', 'App only, or email too?'), options: [{ label: T('Solo app', 'App only'), recommended: true }, { label: T('Anche e-mail', 'Email too') }] }] });
  alive.add('d:' + d1.id);

  const p = await M.collectProject(repo, { alive });
  p.running = [];
  p.env = E.checks({ maat: { version: '2.2.4', scope: 'user' }, git: '2.47.1', claude: { path: 'claude', found: true }, testCommand: p.testCommand });
  // what the hooks would report while Claude waits for a permission in the terminal (lib/model.js pendingAsk)
  const vat = p.tasks.find(t => t.id === tVat.id);
  if (vat) { vat.ask = { kind: 'perm', at: Date.now() - 40000, message: T('Claude ha bisogno del tuo permesso per usare Bash', 'Claude needs your permission to use Bash'), verb: T('Esegue', 'Runs'), text: 'npm install --save-dev vitest', cmd: 'npm install --save-dev vitest', tool: 'Bash' }; vat.view = 'wait'; }
  // the automatic test → fix → test loop (lib/fix.js nextTestFix): green after two rounds
  const disc = p.tasks.find(t => t.id === tDisc.id);
  if (disc) disc.testFix = { n: 2, ok: true, stopped: null, names: [] };
  const files = { [repo]: await G.trackedFiles(repo).catch(() => []) };
  return { p, files, repo };
}

// After the model: one scenario per page (the panel's own API, window.__maatStudio). Loaded with the page nonce.
const SHOT_JS = `'use strict';
(function () {
  const q = new URLSearchParams(location.search), shot = q.get('shot') || document.documentElement.dataset.shot;
  window.addEventListener('message', function once(e) {
    if (!e.data || e.data.type !== 'model') return;
    window.removeEventListener('message', once);
    setTimeout(() => {
      const S = window.__maatStudio, p = window.__FX.model.projects[0], by = s => (p.tasks.find(t => t.title.startsWith(s)) || {}).id;
      const sc = window.__SHOTS[shot] || {};
      if (sc.go) S.go(Object.assign({ project: sc.go.view === 'home' || sc.go.view === 'inbox' ? '*' : p.repo }, sc.go, sc.go.task ? { task: by(sc.go.task) } : {}));
      if (sc.studio) { S.go({ view: 'specs', project: p.repo }); S.newSpec(); S.setStudio(Object.assign({}, S.studio(), { fields: sc.studio })); }
      document.documentElement.dataset.ready = '1';
    }, 80);
  });
})();`;

function page(html, shot, title) {
  const nonce = (/nonce="([^"]+)"/.exec(html) || [])[1];
  if (!nonce) throw new Error('no nonce in the panel HTML');
  const e2e = f => fileUrl(path.join(OUT, 'e2e', f));
  const host = `<title>${title}</title><style id="e2e-webview-defaults">${WEBVIEW_DEFAULT_CSS}</style>`
    + `<script nonce="${nonce}" src="${e2e('themes.js')}"></script><script nonce="${nonce}" src="${e2e('fx.js')}"></script><script nonce="${nonce}" src="${e2e('vscode-mock.js')}"></script><script nonce="${nonce}" src="${e2e('shots.js')}"></script>`;
  const i = html.indexOf('<link rel="stylesheet"');
  return html.slice(0, i).replace('<html ', `<html data-shot="${shot}" `) + host + html.slice(i);
}

(async () => {
  fs.mkdirSync(path.join(OUT, 'e2e'), { recursive: true });
  const { p, files, repo } = await build();
  const html = await realHtml(repo);
  for (const f of ['vscode-mock.js', 'themes.js']) fs.copyFileSync(path.join(__dirname, 'panel', f), path.join(OUT, 'e2e', f));
  const eng = id => ({ id, label: 'Claude Code', account: 'claude.ai', claude: true, login: true, loginCheck: 'done', maat: true, maatVersion: '2.2.4', maatMin: '2.1.0', method: '', ready: true, install: [], maatConflict: '' });
  const setup = { lang: LANG, taskMode: 'maat', dictation: { setting: 'auto', id: 'browser', label: 'Browser', why: '', spare: [], hasKey: false, windows: true }, loginCheck: 'done', engine: 'claude', engineLabel: 'Claude Code', account: 'claude.ai', claude: true, login: true, maat: true, maatVersion: '2.2.4', maatMin: '2.1.0', project: true, ready: true, engines: { claude: eng('claude') }, needChoice: false };
  const done = p.tasks.filter(t => typeof t.percent === 'number');
  const model = { projects: [p], busy: null, claude: 'claude', setup, tourDone: true, percent: done.length ? Math.round(done.reduce((n, t) => n + t.percent, 0) / done.length) : null };
  const shots = {
    '1-flow': { go: { view: 'flow' } },
    '2-task-tests': { go: { view: 'task', task: T('Sconti', 'Cart discounts'), dtab: 'summary' } },
    '3-permission': { go: { view: 'task', task: T('Totale', 'Cart total'), dtab: 'summary' } },
    '4-new-spec': { studio: { title: T('Coupon valido una volta per cliente', 'One coupon use per customer'), goal: T('Oggi un cliente può riusare lo stesso coupon: deve valere una volta sola.', 'Today a customer can reuse the same coupon: it should work only once.'), behaviour: T('Al secondo uso il carrello mostra «Hai già usato questo coupon» e il totale non cambia.', 'On the second use the cart shows «You have already used this coupon» and the total does not change.'), criteria: [T('Il secondo uso mostra l\'errore e il totale resta uguale', 'The second use shows the error and the total stays the same'), T('Un coupon nuovo applica lo sconto', 'A new coupon applies the discount')], outOfScope: '', where: 'src/cart/', delicate: [] } },
    '5-home': { go: { view: 'home' } },
  };
  // the temporary folders (which may contain the user's name) become a neutral path, the same everywhere in the data
  const root = path.dirname(repo), roots = [...new Set([root, fs.realpathSync(root)])];
  let fx = JSON.stringify({ model, files, timeline: {}, search: {} });
  for (const r of roots) fx = fx.split(JSON.stringify(r).slice(1, -1)).join('~/code');
  if (fx.includes(WORK) || /\/mnt\/|\/Users\/|[A-Za-z]:\\\\/.test(fx)) throw new Error('a local path is still in the sample data');
  fs.writeFileSync(path.join(OUT, 'e2e', 'fx.js'), `window.__FX = ${fx.replace(/</g, '\\u003c')};\nwindow.__SHOTS = ${JSON.stringify(shots)};\n`);
  fs.writeFileSync(path.join(OUT, 'e2e', 'shots.js'), SHOT_JS);
  const list = {};
  for (const name of Object.keys(shots)) { const f = path.join(OUT, `${name}.html`); fs.writeFileSync(f, page(html, name, `Maat Studio — ${name}`)); list[name] = fileUrl(f) + '?theme=dark'; }
  fs.writeFileSync(path.join(OUT, 'shots.json'), JSON.stringify(list, null, 2));
  console.log(`tasks: ${p.tasks.map(t => `${t.title}=${t.st}${t.ask ? '+ask' : ''}`).join(' | ')}`);
  console.log(`pages: ${Object.keys(list).join(', ')} in ${OUT}`);
  process.exit(0);
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
