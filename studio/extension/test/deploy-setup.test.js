'use strict';
require('./lang-it');
// La pubblicazione da impostare: i comandi riconosciuti dai file (lib/deploy-detect.js), il dialogo nel pannello
// (media/panel/deploy-setup.js) e il salvataggio nell'estensione, con ogni «non impostato» che porta lì.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { execFileSync } = require('child_process');
const DD = require('../lib/deploy-detect');
const S = require('../lib/studio');
const { fakeVscode } = require('./helpers');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-deploy-')));

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
function el() {
  const o = { dataset: {}, tagName: 'DIV', innerHTML: '', textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, querySelector: () => null, querySelectorAll: () => [], appendChild(c) { return c; }, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, contains: () => false, focus() {}, closest: () => null };
  return new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()), set: (t, k, v) => { t[k] = v; return true; } });
}
function panel() {
  const ids = {}, win = {};
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return () => {};
    if (k === 'getElementById') return id => (ids[id] = ids[id] || el());
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
    if (k === 'createElement') return () => el();
    if (k === 'activeElement') return null;
    return any();
  } });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { (win[type] = win[type] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1280, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const m of read('extension.js').matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(read(path.join('media', m[1])), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  return { ids, run: expr => vm.runInContext(expr, ctx), model: d => win.message.forEach(fn => fn({ data: { type: 'model', data: d } })) };
}

test('deploy-detect: script di npm/pnpm, Makefile, script di rilascio e piattaforme; nomi strani e ambienti ignoti esclusi', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { build: 'x', 'deploy:staging': 'x', 'deploy:prod': 'x', release: 'x', 'deploy:docs': 'x', 'deploy:$(rm)': 'x', predeploy: 'x' } }));
  fs.writeFileSync(path.join(d, 'pnpm-lock.yaml'), '');
  fs.writeFileSync(path.join(d, 'Makefile'), 'deploy-dev:\n\t./x\nDEPLOY := 1\ndeploy_production: build\n\t./y\n');
  fs.mkdirSync(path.join(d, 'script')); fs.writeFileSync(path.join(d, 'script', 'deploy-dev.sh'), '#!/bin/sh\n');
  fs.writeFileSync(path.join(d, 'script', 'deploy prod.sh'), '');
  fs.writeFileSync(path.join(d, 'vercel.json'), '{}');
  const g = DD.detect(d);
  assert.deepStrictEqual(g.dev.map(x => x.cmd), ['pnpm run deploy:staging', 'make deploy-dev', 'bash script/deploy-dev.sh', 'pnpm run release', 'npx vercel deploy --yes']);
  assert.deepStrictEqual(g.prod.map(x => x.cmd), ['pnpm run deploy:prod', 'make deploy_production', 'pnpm run release', 'npx vercel deploy --prod --yes']);
  assert.strictEqual(g.dev[0].why, 'script «deploy:staging» in package.json');
  assert.ok(!JSON.stringify(g).includes('docs') && !JSON.stringify(g).includes('rm') && !JSON.stringify(g).includes('predeploy') && !JSON.stringify(g).includes('deploy prod'), 'esclusi');
  assert.deepStrictEqual(DD.detect(tmp()), { dev: [], prod: [] }, 'niente da riconoscere');
  assert.deepStrictEqual(DD.detect(null), { dev: [], prod: [] });
  fs.writeFileSync(path.join(d, 'package.json'), '{rotto');
  assert.ok(Array.isArray(DD.detect(d).dev), 'package.json illeggibile: niente errore');
  assert.match(DD.claudeRequest('prod'), /script\/deploy-prod\.sh/);
  assert.match(DD.claudeRequest('dev'), /script\/deploy-dev\.sh.*chiedimelo prima di scrivere.*Non eseguire lo script/s);
});

test('dialogo: proposte con «Usa», i campi spiegati, i controlli; Salva / Togli / Fallo preparare a Claude mandano la richiesta giusta', () => {
  const P = panel();
  const proj = { repo: '/r/negozio', name: 'negozio', base: 'main', percent: 0, links: [], events: [], env: [], order: [], drafts: [], sim: {}, testSuites: [], tasks: [],
    deploy: { dev: '', prod: 'npm run deploy:prod' }, deployUrl: { dev: '', prod: 'https://www.esempio.it' }, deployGuess: { dev: [{ cmd: 'npm run deploy:staging', why: 'script «deploy:staging» in package.json' }], prod: [{ cmd: 'npm run deploy:prod', why: 'x' }] } };
  P.model({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [proj] });
  P.run("selProject = '/r/negozio'");
  P.run("deployDialog('dev')");
  const m = P.ids.modal;
  assert.match(m.innerHTML, /Pubblicazione su DEV/);
  assert.match(m.innerHTML, /Trovati nei file del progetto/);
  assert.match(m.innerHTML, /npm run deploy:staging/);
  assert.match(m.innerHTML, /MAAT_DEPLOY_ENV \(dev\) e MAAT_COMMIT/);
  assert.match(m.innerHTML, /Indirizzo \(facoltativo\)/);
  assert.match(m.innerHTML, /Fallo preparare a Claude/);
  assert.doesNotMatch(m.innerHTML, /Togli il comando/, 'non impostato: niente da togliere');
  const ev = (sel, dataset = {}) => ({ target: { closest: s => (s === sel ? { dataset } : null), classList: { contains: () => false }, tagName: 'BUTTON' } });
  const sent = () => JSON.parse(JSON.stringify(P.run('window.__sent || []'))).filter(x => x.type === 'action');
  // «Usa» mette il comando nel campo
  m.onclick(ev('[data-dsg]', { dsg: '0' }));
  assert.strictEqual(P.ids.dscmd.value, 'npm run deploy:staging');
  // controlli: vuoto, più righe, indirizzo non http
  P.ids.dscmd.value = ''; P.ids.dsurl.value = '';
  m.onclick(ev('[data-modal]', { modal: 'ok' }));
  assert.match(P.ids.dserr.textContent, /Scrivi il comando/); assert.strictEqual(sent().length, 0);
  P.ids.dscmd.value = 'a\nb'; m.onclick(ev('[data-modal]', { modal: 'ok' }));
  assert.match(P.ids.dserr.textContent, /su una riga/);
  P.ids.dscmd.value = 'npm run deploy:staging'; P.ids.dsurl.value = 'dev.esempio.it'; m.onclick(ev('[data-modal]', { modal: 'ok' }));
  assert.match(P.ids.dserr.textContent, /http:\/\/ o https:\/\//); assert.strictEqual(sent().length, 0);
  P.ids.dsurl.value = ' https://dev.esempio.it '; m.onclick(ev('[data-modal]', { modal: 'ok' }));
  assert.deepStrictEqual(sent().pop(), { type: 'action', action: 'deploySave', project: '/r/negozio', id: null, arg: { env: 'dev', cmd: 'npm run deploy:staging', url: 'https://dev.esempio.it' } });
  assert.strictEqual(m.innerHTML, '', 'chiuso');
  // produzione già impostata: «Togli il comando»; la proposta uguale al comando non si ripete
  P.run("deployDialog('prod')");
  assert.match(m.innerHTML, /Pubblicazione in produzione/); assert.match(m.innerHTML, /mai da solo/); assert.match(m.innerHTML, /Togli il comando/);
  assert.doesNotMatch(m.innerHTML, /Trovati nei file/, 'l\'unica proposta è già il comando');
  assert.match(m.innerHTML, /value="https:\/\/www\.esempio\.it"/);
  m.onclick(ev('[data-modal]', { modal: 'off' }));
  assert.deepStrictEqual(sent().pop().arg, { env: 'prod', cmd: '', url: '' });
  P.run("deployDialog('prod')");
  m.onclick(ev('[data-dsclaude]'));
  assert.deepStrictEqual([sent().pop().action, sent().pop().arg], ['deployAsk', { env: 'prod' }]);
  // in inglese
  P.run("window.MaatI18n.setLang('en')"); P.run("deployDialog('dev')");
  assert.match(m.innerHTML, /DEV deploy/); assert.match(m.innerHTML, /Have Claude prepare it/); assert.doesNotMatch(m.innerHTML, /Comando|Indirizzo|Trovati/);
});

test('Flusso e barra: ogni «non impostato» apre il dialogo; il nodo Test senza comando porta a impostarlo; ↗ con l\'indirizzo', () => {
  const P = panel();
  const t = { id: 'a', title: 'A', st: 'merged', at: 4, percent: 100, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: '/r/negozio/.wt/a', branch: 'maat/a', created: 1, mergedAt: Date.now(), mergeCommit: 'c1' };
  const proj = { repo: '/r/negozio', name: 'negozio', base: 'main', percent: 0, links: [], events: [], env: [], order: ['a'], drafts: [], sim: {}, testSuites: [], tasks: [t], deploy: { dev: 'npm run deploy:dev', prod: '' }, deployUrl: { dev: 'https://dev.esempio.it', prod: '' }, deployed: { dev: null, prod: null, hidden: [] } };
  P.model({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [proj] });
  const bar = P.run("deployBar(projects()[0])");
  assert.match(bar, /data-act="deploySetup" data-arg="prod"[^>]*>non impostato · Imposta…/);
  assert.match(bar, /data-act="openDeployUrl" data-arg="dev"/);
  const node = P.run("deployNode(projects()[0], projects()[0].tasks[0], 'prod')");
  assert.match(node, /data-act="deploySetup" data-arg="prod"/); assert.match(node, /non impostato/);
  const tn = P.run("testNode(projects()[0], projects()[0].tasks[0], 'off')");
  assert.match(tn, /data-act="setTestCommand"/); assert.match(tn, /nessun comando/); assert.match(tn, /Clic per impostarlo/);
});

function ext(t, files = {}) {
  const root = tmp(), repo = path.join(root, 'negozio');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [k, v] of Object.entries({ 'README.md': '# n\n', ...files })) { fs.mkdirSync(path.dirname(path.join(repo, k)), { recursive: true }); fs.writeFileSync(path.join(repo, k), v); }
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.__answers = answers;
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const e = require('../extension.js');
  const subs = [];
  const api = e.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; });
  const model = () => f.posted.filter(m => m.type === 'model').pop();
  return { repo, f, api, model };
}

test('estensione: salva comando e indirizzo, rifiuta i valori sbagliati, toglie; «Fallo preparare a Claude» apre la task; «Pubblica» senza comando apre il dialogo', { timeout: 60000 }, async t => {
  const E = ext(t, { 'package.json': JSON.stringify({ scripts: { 'deploy:dev': 'x' } }) });
  const { f } = E;
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await E.api._test.refresh();
  let p = E.model().data.projects[0];
  assert.deepStrictEqual(p.deployGuess.dev, [{ cmd: 'npm run deploy:dev', why: 'script «deploy:dev» in package.json' }], 'proposto dai file');
  await f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: ' npm run deploy:dev ', url: 'https://dev.esempio.it' } });
  assert.deepStrictEqual([(await S.loadSettings(E.repo)).deploy.dev, (await S.loadSettings(E.repo)).deployUrl.dev], ['npm run deploy:dev', 'https://dev.esempio.it']);
  assert.ok(f.posted.some(m => m.type === 'toast' && /Pubblicazione su DEV: comando salvato/.test(m.text)));
  p = E.model().data.projects[0];
  assert.deepStrictEqual([p.deploy.dev, p.deployUrl.dev], ['npm run deploy:dev', 'https://dev.esempio.it']);
  // valori sbagliati: niente salvato
  await f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'prod', cmd: 'a\nb', url: '' } }).catch(() => {});
  await f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'prod', cmd: 'x', url: 'javascript:alert(1)' } }).catch(() => {});
  assert.strictEqual((await S.loadSettings(E.repo)).deploy.prod, undefined, 'niente salvato');
  // ↗: apre l'indirizzo salvato, non uno mandato dal pannello
  await f.send({ type: 'action', action: 'openDeployUrl', project: E.repo, arg: 'dev' });
  assert.deepStrictEqual(f.executed.filter(x => x[0] === 'openExternal').pop(), ['openExternal', 'https://dev.esempio.it']);
  // togli
  await f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: '', url: 'https://dev.esempio.it' } });
  assert.deepStrictEqual([(await S.loadSettings(E.repo)).deploy.dev, (await S.loadSettings(E.repo)).deployUrl.dev], ['', '']);
  // «Pubblica» senza comando: il pannello con il dialogo
  await f.send({ type: 'action', action: 'deploy', project: E.repo, arg: 'dev' });
  const sel = f.posted.filter(m => m.type === 'model' && m.select).pop();
  assert.deepStrictEqual(sel && sel.select, { project: E.repo, view: 'flow', deploy: 'dev' });
  // «Fallo preparare a Claude»: una task con la richiesta
  await f.send({ type: 'action', action: 'deployAsk', project: E.repo, arg: { env: 'dev' } });
  await E.api._test.refresh();
  const task = E.model().data.projects[0].tasks.find(x => /script\/deploy-dev\.sh/.test(x.request || ''));
  assert.ok(task, 'task creata');
  assert.ok(!f.shown.some(s => /^ERRORE/.test(String(s)) && !/riga|indirizzo/i.test(String(s))), f.shown.join('\n'));
});

// «Dopo l'unione»: DEV parte da solo (predefinito, senza conferma), «fermati» no, «fino alla produzione» propone la
// produzione dopo DEV (che chiede comunque conferma); la cartella principale con file non in un commit: niente DEV
// automatico, un avviso con il pulsante. «Salta i test» registra la scelta.
test('dopo l\'unione: DEV da solo, «fermati» no, «fino alla produzione» propone la produzione; cartella sporca: avviso', { timeout: 90000 }, async t => {
  const A = require('../lib/actions');
  const E = ext(t, { 'a.txt': 'a\n' });
  const { f, repo } = E;
  const log = path.join(path.dirname(repo), 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + ' ' + process.env.MAAT_COMMIT + '\\n')" "${log.replace(/\\/g, '/')}"`;
  await S.saveSettings(repo, { deploy: { dev: cmd, prod: cmd } });
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
  const wait = async (ok, what) => { for (let i = 0; i < 300 && !ok(); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(ok(), what + ' · ' + JSON.stringify(pubs()) + ' · ' + f.shown.slice(-6).join(' | ')); };
  const ready = async (title, stopAt, file) => {
    const x = await A.createTask(repo, { request: title, mode: 'free', ...(stopAt ? { stopAt } : {}) });
    fs.writeFileSync(path.join(x.worktree, file), file + '\n');
    fs.mkdirSync(path.join(x.worktree, '.maat'), { recursive: true });
    fs.writeFileSync(path.join(x.worktree, '.maat', 'status.json'), JSON.stringify({ step: 'done', state: 'done', native: true }));
    await E.api._test.refresh();
    return x;
  };
  const merge = async (x, ...then) => {
    answersPush({ match: /^Unire «/, reply: 'Unisci' }, { match: /è unita in/, reply: 'Più tardi' }, ...then);
    await f.send({ type: 'action', action: 'merge', project: repo, id: x.id });
  };
  const answersPush = (...xs) => f.__answers.push(...xs);
  // 1. predefinito: DEV parte da solo, senza la finestra di conferma
  const a = await ready('Coupon', null, 'c.txt');
  assert.strictEqual(E.model().data.projects[0].tasks.find(x => x.id === a.id).stopAt, 'dev', 'predefinito: DEV');
  await merge(a);
  await wait(() => pubs().length === 1, 'DEV partito da solo');
  assert.match(pubs()[0], /^dev [0-9a-f]{40}$/);
  assert.ok(!f.shown.some(s => /^Pubblicare su DEV/.test(String(s))), 'nessuna conferma per DEV');
  // 2. «fermati»: niente
  const b = await ready('Banner', 'merge', 'b.txt');
  await merge(b);
  await new Promise(r => setTimeout(r, 800));
  assert.strictEqual(pubs().length, 1, '«fermati»: nessuna pubblicazione');
  // 3. «fino alla produzione»: DEV, poi l'avviso; la produzione con il clic e la conferma
  const c = await ready('Carrello', 'prod', 'k.txt');
  await merge(c, { match: /su DEV: quando l'hai controllata/, reply: 'Pubblica in produzione…' }, { match: /PRODUZIONE/, reply: 'Pubblica in produzione' });
  await wait(() => pubs().length === 3, 'DEV e poi produzione (dopo clic e conferma)');
  assert.deepStrictEqual(pubs().slice(1).map(x => x.split(' ')[0]), ['dev', 'prod']);
  assert.ok(f.shown.some(s => /^Pubblicare in PRODUZIONE/.test(String(s))), 'la produzione ha chiesto conferma');
  // 4. cartella principale con file tracciati modificati: niente DEV automatico, l'avviso con il pulsante
  const d = await ready('Docs', null, 'd.txt');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'cambiato\n');
  await merge(d);
  await wait(() => f.shown.some(s => /DEV non pubblicato in automatico dopo l'unione: nella cartella principale ci sono 1 file/.test(String(s))), 'avviso');
  assert.strictEqual(pubs().length, 3, 'nessuna pubblicazione');
  assert.ok(f.buttons.some(x => /DEV non pubblicato in automatico/.test(x.msg) && x.items.includes('Pubblica su DEV…')), 'con il pulsante');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  // 5. la scelta si cambia sulla task; «Salta i test» registra la scelta
  const g = await ready('Gift', null, 'g.txt');
  await f.send({ type: 'action', action: 'setStop', project: repo, id: g.id, arg: 'prod' });
  await f.send({ type: 'action', action: 'setStop', project: repo, id: g.id, arg: 'boh' });
  assert.strictEqual(E.model().data.projects[0].tasks.find(x => x.id === g.id).stopAt, 'prod');
  await f.send({ type: 'action', action: 'skipTests', project: repo, id: g.id });
  assert.ok(fs.existsSync(path.join(g.worktree, '.maat', 'studio', 'skip-tests.json')), '«Salta i test» funziona');
  assert.ok(!f.shown.some(s => /^ERRORE/.test(String(s))), f.shown.join('\n'));
});
