'use strict';
// Model fixtures for the level-2 panel pages, produced by the REAL lib/model.js (and the real risk, foresight, search
// and timeline code) from temporary git repositories: 0, 3 and 30 tasks in mixed states.
// Needs CLAUDE_CONFIG_DIR and CODEX_HOME pointing to a FAKE home (panel-page.js sets them).
const fs = require('fs');
const path = require('path');
const EXT = path.join(__dirname, '..', '..');
const M = require(path.join(EXT, 'lib', 'model'));
const A = require(path.join(EXT, 'lib', 'actions'));
const S = require(path.join(EXT, 'lib', 'studio'));
const G = require(path.join(EXT, 'lib', 'git'));
const E = require(path.join(EXT, 'lib', 'env'));
const RK = require(path.join(EXT, 'lib', 'risk'));
const CF = require(path.join(EXT, 'lib', 'conflicts'));
const SR = require(path.join(EXT, 'lib', 'search'));
const CPT = require(path.join(EXT, 'lib', 'checkpoints'));
const TH = require(path.join(EXT, 'lib', 'timeline-host'));
const SC = require('./scenario');
const TR = require('./transcripts');

const write = SC.write;
const git = SC.git;
const MIN = 60000;

// One task brought to a state: files, commit, status, transcript. kind: plan|code|you|stop|review|try|done|red|block|merged
async function shape(repo, t, kind, i, nodeCmd) {
  if (!t.worktree) return;
  const wt = t.worktree;
  const name = `t${i}`;
  const sid = `0000${String(i).padStart(4, '0')}-1111-4c4c-8888-${String(100000000000 + i)}`;
  const T = TR.claude(wt, sid);
  const t0 = Date.now() - (40 - i) * MIN;
  T.user(`/maat:change ${t.request}`, t0);
  T.say(`Piano per ${t.title}: zibaldone-${name}, file src/${name}.js.`, t0 + MIN);
  fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.maat', 'studio', 'session.json'), JSON.stringify({ session_id: sid, transcript_path: T.file }));
  const st = o => A.writeStatus(wt, o);
  if (kind === 'plan') return st({ step: 'plan', state: 'running', note: 'Legge il codice e prepara il piano', files: [`src/${name}.js`] });
  if (kind === 'you') return st({ step: 'plan', state: 'waiting', note: 'Una scelta prima del codice', questions: [{ id: 'q1', text: 'Formato di uscita?', why: 'Cambia i test', options: [{ label: 'CSV', recommended: true }, { label: 'JSON' }] }, { id: 'q2', text: 'Serve la paginazione?', options: ['Sì', 'No'] }] });
  write(wt, `src/${name}.js`, `'use strict';\nexports.v = () => 'zibaldone-${name}';\n`);
  write(wt, `test/${name}.test.js`, `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\ntest('${name}', () => assert.strictEqual(require('../src/${name}.js').v(), ${kind === 'red' ? "'no'" : `'zibaldone-${name}'`}));\n`);
  if (i % 3 === 0) { const f = path.join(wt, 'shared.js'); const ls = fs.readFileSync(f, 'utf8').split('\n'); ls[2] = `exports.label = 'v${i}';`; fs.writeFileSync(f, ls.join('\n')); }
  T.tool('Write', { file_path: path.join(wt, 'src', `${name}.js`) }, t0 + 2 * MIN);
  if (kind === 'code') return st({ step: 'code', state: 'running', note: 'Scrive codice e test', todo: [{ text: 'Codice', done: true }, { text: 'Test', done: false }] });
  if (kind === 'stop') return st({ step: 'code', state: 'stopped', note: 'Errore: dipendenza mancante (finto)' });
  git(wt, 'add', '-A', '--', 'src', 'test', 'shared.js');
  git(wt, 'commit', '-q', '-m', `fixture ${name}`);
  await CPT.create(wt, t.id, { reason: 'start', label: t.title }).catch(() => null);
  if (kind === 'review') return st({ step: 'review', state: 'running', note: 'Revisione indipendente' });
  if (kind === 'try') return st({ step: 'try', state: 'running', note: 'Prova reale', preview: 'http://localhost:5173' });
  st({ step: 'done', state: 'done', note: 'Fatta', summary: `Aggiunto src/${name}.js.`, tests: { passed: kind === 'red' ? 0 : 1, failed: kind === 'red' ? 1 : 0 } });
  T.say(`Fatto: zibaldone-${name}.`, t0 + 5 * MIN);
  if ((kind === 'done' || kind === 'red' || kind === 'merged') && nodeCmd) {
    const tree = await G.contentTree(wt).catch(() => null);
    const r = await S.runCommand(wt, nodeCmd);
    await S.saveTestRun(repo, t.id, { ...r, ...S.summarizeTests(r.tail), tail: r.tail.slice(-3000), tree, treeAfter: tree, artifacts: [], sourceChanged: [], config: S.suiteKey({ name: S.DEFAULT_SUITE, command: nodeCmd }), suite: S.DEFAULT_SUITE });
  }
}

const KINDS30 = ['plan', 'code', 'you', 'stop', 'review', 'try', 'done', 'red', 'done', 'merged'];

async function build(root, n, { nodeCmd = null } = {}) {
  const repo = SC.initRepo(path.join(root, `fx${n}`), 'shop');
  if (nodeCmd) await S.saveSettings(repo, { testCommand: nodeCmd });
  const alive = new Set();
  const made = [];
  for (let i = 0; i < n; i++) {
    const kind = n === 3 ? ['code', 'you', 'done'][i] : KINDS30[i % KINDS30.length];
    const titles = ['Esporta gli ordini in CSV', 'Coupon una volta sola', 'Totale con IVA', 'Pagamento PayPal', 'Promemoria SMS', 'Ricerca prodotti', 'Filtro per data', 'Pagina profilo', 'Login con Google', 'Report mensile'];
    const title = `${titles[i % titles.length]}${i >= titles.length ? ` ${Math.floor(i / titles.length) + 1}` : ''}`;
    let t;
    if (n === 30 && i === 29) t = await A.createTask(repo, { request: `${title}: aspetta la prima`, mode: 'change', title, waitForId: made[0].id });
    else t = await A.createTask(repo, { request: `${title}: richiesta di prova ${i}`, mode: 'change', title, depth: i % 2 ? 'medium' : 'minimal' });
    made.push(t);
    await shape(repo, t, kind, i, nodeCmd);
    if (['plan', 'code', 'you', 'review', 'try', 'done', 'red'].includes(kind)) alive.add(t.id);
    if (kind === 'merged') { try { await A.mergeTask(repo, t.id); } catch (e) { console.error(`merge ${title}: ${e.message}`); } }
  }
  if (n === 30) { // two attempts of the same request, and a task started from another one
    const [a, b] = await A.createAttempts(repo, { request: 'Due tentativi: cache dei prezzi', mode: 'change', title: 'Cache dei prezzi' }, ['claude', 'codex']);
    await shape(repo, a, 'done', 40, null); await shape(repo, b, 'done', 41, null);
    alive.add(a.id); alive.add(b.id);
  }
  if (n >= 3) { // drafts: one with questions, one ready
    const d1 = await S.saveDraft(repo, { kind: 'guided', fields: { title: 'Notifiche push', goal: 'Avvisare i clienti quando l\'ordine parte' }, session: true, how: 'questions', started: Date.now() - 20 * MIN, depth: 'medium' });
    const dir1 = S.draftWorkDir(repo, d1.id); fs.mkdirSync(dir1, { recursive: true });
    S.writeJson(path.join(dir1, 'status.json'), { step: 'questions', state: 'waiting', note: 'Tre domande', questions: [{ id: 'q1', text: 'Solo app o anche e-mail?', options: [{ label: 'Solo app', recommended: true }, { label: 'Anche e-mail' }] }, { id: 'q2', text: 'Chi può spegnerle?' }] });
    alive.add('d:' + d1.id);
    const d2 = await S.saveDraft(repo, { kind: 'free', free: '# Esportazione PDF\n\nLe fatture si scaricano in PDF.', session: true, how: 'questions', started: Date.now() - 50 * MIN });
    const dir2 = S.draftWorkDir(repo, d2.id); fs.mkdirSync(dir2, { recursive: true });
    fs.writeFileSync(path.join(dir2, 'spec.md'), '# Esportazione PDF\n\n## Criteri di accettazione\n\n- [ ] il PDF ha il logo\n');
    S.writeJson(path.join(dir2, 'status.json'), { step: 'done', state: 'done' });
    await S.saveDraft(repo, { kind: 'free', free: 'Idea: tema scuro per il negozio', session: false });
  }
  const p = await M.collectProject(repo, { alive });
  p.running = [];
  p.env = E.checks({ maat: { version: '2.2.0', scope: 'user' }, git: '2.47.1', claude: { path: 'claude', found: true }, testCommand: p.testCommand });
  await RK.attach(p).catch(() => {});
  const fore = CF.createForesight({ minIntervalMs: 0 });
  await fore.schedule(p);
  p.conflicts = fore.view(p);
  try { p.usage = await require(path.join(EXT, 'lib', 'usage')).track(repo, p); } catch { p.usage = null; }
  // data the panel asks for later: files, timeline per task, search results
  const extra = { files: { [repo]: await G.trackedFiles(repo).catch(() => []) }, timeline: {}, search: {} };
  const posts = [];
  const TLH = TH.create({ vscode: {}, post: m => posts.push(m), busy: async (x, f) => f(), alive: () => null, out: { appendLine() {} }, findTask: (r, id) => ({ p, t: p.tasks.find(x => x.id === id) }), baseScheme: 'maat-base', UserError: Error });
  for (const t of p.tasks) { posts.length = 0; try { await TLH.postTimeline(p, t); } catch { /* niente */ } if (posts[0]) extra.timeline[t.id] = posts[0]; }
  for (const q of ['zibaldone', 'zibaldone-t2', 'piano', 'coupon', 'iva']) extra.search[q] = await SR.search([p], q);
  return { project: p, extra, repo };
}

module.exports = { build, KINDS30 };
