'use strict';
require('./lang-it');
// MAAT-03 (0.19.5): validità delle prove salvate. Una prova (di riferimento, d'integrazione, insieme, la corsa dei test di
// una task) vale per l'albero git e le suite, ma anche per l'ambiente in cui è stata fatta: dipendenze installate
// (node_modules, .venv…, fuori da git) e strumenti. Riproduzione dell'audit: test `process.exit(require('dep') === 1 ?
// 0 : 1)`, `dep` in node_modules; 1 ⇒ verde in cache; 2, nessun file tracciato cambiato (né il lockfile) ⇒ la cache
// diceva ancora verde. Qui: librerie (prove salvate, impronta) e l'estensione intera (git vero, VS Code e Claude finti,
// DEV simulato che scrive il commit pubblicato su un file).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode, waitWatch, panelState } = require('./helpers');
const S = require('../lib/studio');
const G = require('../lib/git');
const C = require('../lib/combine');
const ATR = require('../lib/attribution');
// facoltativo: la controprova sul codice di prima (senza lib/proofenv.js) esegue lo stesso tutti i test
let PE = null; try { PE = require('../lib/proofenv'); } catch { /* codice di prima */ }

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = (t, p = 'maat-m3-') => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); if (t) t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* temporanea */ } }); return d; };
// il pacchetto «dep» installato (fuori da git), come lo lascerebbe npm: index.js, package.json e lo stato di npm
function dep(dir, v) {
  const d = path.join(dir, 'node_modules', 'dep');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'index.js'), `module.exports = ${JSON.stringify(v)};\n`);
  if (!fs.existsSync(path.join(d, 'package.json'))) fs.writeFileSync(path.join(d, 'package.json'), '{"name":"dep","version":"1.0.0","main":"index.js"}\n');
  const lock = path.join(dir, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(lock)) fs.writeFileSync(lock, '{"name":"r","lockfileVersion":3,"packages":{"node_modules/dep":{"version":"1.0.0"}}}\n');
}
// la riproduzione esatta dell'audit
const REPRO = "process.exit(require('dep') === 1 ? 0 : 1);\n";
function repoWith(t, files) {
  const root = tmp(t);
  const repo = path.join(root, 'r'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n.venv\n');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), c);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
const SUITES = [{ name: 'Test', command: 'node t.js' }];
const files = dir => { const out = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(p); } }; walk(dir); return out; };

// ---------- librerie ----------

test('M3-21 (1, 2, 3, 14): riproduzione esatta: dep 1 ⇒ verde in cache e riusata; dep 2 senza file tracciati né lockfile cambiati ⇒ rifatta, rossa come combineAndTest', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const lock = fs.readFileSync(path.join(repo, 'node_modules', '.package-lock.json'), 'utf8');
  const a = await ATR.baseline(repo, 'main', SUITES);
  assert.deepStrictEqual([a.cached, a.suites[0].ok], [false, true]);
  const b = await ATR.baseline(repo, 'main', SUITES);
  assert.deepStrictEqual([b.cached, b.suites[0].ok], [true, true], '14: prova valida riusata');
  dep(repo, 2);
  assert.strictEqual(sh(repo, 'status', '--porcelain'), '', 'nessun file tracciato cambiato');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'node_modules', '.package-lock.json'), 'utf8'), lock, '2: lockfile invariato');
  const c = await ATR.baseline(repo, 'main', SUITES);
  assert.strictEqual(c.cached, false, '1: la prova di prima vale ancora con la dipendenza cambiata');
  assert.strictEqual(c.stale, 'env');
  assert.strictEqual(c.suites[0].ok, false, '3: verde che diventa rosso');
  const real = await C.combineAndTest(repo, 'main', [], SUITES, { file: false });
  assert.strictEqual(real.suites[0].ok, false, 'esecuzione vera: rossa');
  // e la prova nuova, rossa, ora vale lei
  const d = await ATR.baseline(repo, 'main', SUITES);
  assert.deepStrictEqual([d.cached, d.suites[0].ok], [true, false]);
});

test('M3-4: rosso che diventa verde (dep 2 → 1): la prova rossa salvata non vale più', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 2);
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).suites[0].ok, false);
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, true);
  dep(repo, 1);
  const r = await ATR.baseline(repo, 'main', SUITES);
  assert.deepStrictEqual([r.cached, r.suites[0].ok], [false, true]);
});

test('M3-5: causa del fallimento cambiata nella dipendenza: la prova rossa si rifà e dice la causa nuova', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': "const d = require('dep'); if (d !== 'ok') { console.log('not ok 1 - x'); console.log('failure: ' + d); process.exit(1); }\n" });
  dep(repo, 'causeA0');
  const a = await ATR.baseline(repo, 'main', SUITES);
  assert.match(a.suites[0].tail, /failure: causeA0/);
  dep(repo, 'causeB0'); // stessa dimensione
  const b = await ATR.baseline(repo, 'main', SUITES);
  assert.strictEqual(b.cached, false);
  assert.match(b.suites[0].tail, /failure: causeB0/);
});

test('M3-6, M3-7: configurazione delle suite cambiata; strumento nel PATH cambiato ⇒ prova rifatta', { timeout: 120000 }, async t => {
  const { root, repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
  const win = process.platform === 'win32';
  const tool = path.join(bin, win ? 'maat-m3-tool.cmd' : 'maat-m3-tool');
  const script = v => win ? `@rem ${v}\r\n@exit /b 0\r\n` : `#!/bin/sh\n# ${v}\nexit 0\n`;
  fs.writeFileSync(tool, script(1)); fs.chmodSync(tool, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = bin + path.delimiter + oldPath;
  t.after(() => { process.env.PATH = oldPath; });
  const suites = [{ name: 'Test', command: 'maat-m3-tool && node t.js' }];
  await ATR.baseline(repo, 'main', suites);
  assert.strictEqual((await ATR.baseline(repo, 'main', suites)).cached, true);
  // 6: un altro comando (le suite) ⇒ un'altra prova
  assert.strictEqual((await ATR.baseline(repo, 'main', [{ name: 'Test', command: 'node t.js --x' }])).cached, false, '6: suite cambiate');
  // 7: lo strumento della suite aggiornato (stesso percorso, file nuovo)
  await sleep(20);
  fs.writeFileSync(tool + '.new', script(2)); fs.chmodSync(tool + '.new', 0o755); fs.renameSync(tool + '.new', tool);
  const r = await ATR.baseline(repo, 'main', suites);
  assert.deepStrictEqual([r.cached, r.stale], [false, 'env'], '7: runtime cambiato');
  // e un altro «node» davanti nel PATH (nvm use): cambia l'impronta degli strumenti
  const before = await PE.fingerprint(repo, { commands: ['node t.js'] });
  const shim = path.join(bin, win ? 'node.cmd' : 'node');
  fs.writeFileSync(shim, win ? `@"${process.execPath}" %*\r\n` : '#!/bin/sh\nexec ' + process.execPath + ' "$@"\n'); fs.chmodSync(shim, 0o755);
  const after = await PE.fingerprint(repo, { commands: ['node t.js'] });
  assert.deepStrictEqual(PE.compare(PE.brief(before), after).changed, ['tools']);
});

test('M3-8: ambiente virtuale Python cambiato (pacchetto aggiornato, file di ingresso riscritto); __pycache__ e node_modules/.cache scritti dai test non contano', { timeout: 60000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const site = path.join(repo, '.venv', 'lib', 'python3.11', 'site-packages');
  fs.mkdirSync(path.join(site, 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(site, 'pkg-1.0.dist-info'));
  fs.writeFileSync(path.join(repo, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\nversion = 3.11.4\n');
  fs.writeFileSync(path.join(site, 'pkg', '__init__.py'), 'X = 1\n');
  // con la prova di riferimento: venv cambiato ⇒ rifatta
  await ATR.baseline(repo, 'main', SUITES);
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, true);
  fs.writeFileSync(path.join(repo, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\nversion = 3.11.9\n');
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, false, 'pyvenv.cfg cambiato');
  await sleep(20);
  fs.writeFileSync(path.join(site, 'pkg', '__init__.py'), 'X = 3\n');
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, false, 'file di ingresso del pacchetto riscritto');
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  const f0 = await fp();
  assert.ok(f0.ok && f0.parts['.venv'] !== 'absent');
  // scritture dei test stessi: nessuna prova invalidata (nessun ciclo di riesecuzioni)
  fs.mkdirSync(path.join(site, 'pkg', '__pycache__')); fs.writeFileSync(path.join(site, 'pkg', '__pycache__', '__init__.cpython-311.pyc'), 'x');
  fs.mkdirSync(path.join(repo, 'node_modules', '.cache', 'jest'), { recursive: true }); fs.writeFileSync(path.join(repo, 'node_modules', '.cache', 'jest', 'a'), 'x');
  assert.strictEqual((await fp()).digest, f0.digest, 'cache dei test ⇒ ambiente invariato');
  // il file di ingresso del pacchetto riscritto (stessa dimensione)
  await sleep(20);
  fs.writeFileSync(path.join(site, 'pkg', '__init__.py'), 'X = 2\n');
  const f1 = await fp();
  assert.deepStrictEqual(PE.compare(PE.brief(f0), f1).changed, ['.venv']);
  // un pacchetto aggiornato (dist-info nuova)
  fs.renameSync(path.join(site, 'pkg-1.0.dist-info'), path.join(site, 'pkg-1.1.dist-info'));
  assert.notStrictEqual((await fp()).digest, f1.digest);
  // npm che fissa l'mtime dei file estratti: stessa data, stessa dimensione, il ctime cambia
  const idx = path.join(repo, 'node_modules', 'dep', 'index.js');
  const f2 = await fp();
  const st = fs.statSync(idx);
  await sleep(20);
  fs.writeFileSync(idx, 'module.exports = 7;\n'); fs.utimesSync(idx, st.atime, st.mtime);
  assert.deepStrictEqual(PE.compare(PE.brief(f2), await fp()).changed, ['node_modules'], 'mtime rimesso com\'era: si vede lo stesso');
});

test('M3-9, M3-10, M3-11, M3-12: scadute, formato precedente (senza firme v. o impronta), danneggiate ⇒ rifatte, senza errori', { timeout: 60000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  let runs = 0;
  const run = async (r, sha) => { runs++; return { baseSha: sha, mergedTree: sh(repo, 'rev-parse', `${sha}^{tree}`), suites: [{ name: 'Test', ok: true, code: 0, tail: 'ok' }] }; };
  const head = sh(repo, 'rev-parse', 'main');
  await ATR.baselineAt(repo, head, SUITES, { run });
  await ATR.baselineAt(repo, head, SUITES, { run });
  assert.strictEqual(runs, 1);
  const dir = path.join(await S.home(repo), 'tests', 'riferimento');
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const again = async (content, why) => { fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content)); const n = runs; const r = await ATR.baselineAt(repo, head, SUITES, { run }); assert.strictEqual(runs, n + 1, why); assert.strictEqual(r.cached, false); fs.writeFileSync(file, JSON.stringify(rec)); };
  await again({ ...rec, at: Date.now() - 8 * 24 * 3600 * 1000 }, '9: scaduta');
  await again({ ...rec, at: Date.now() + 3600 * 1000 }, '9: dal futuro');
  const { env, sig, ...v094 } = rec; void env; void sig;
  await again(v094, '11: formato della 0.19.4 (senza impronta e versione delle firme)');
  await again({ ...rec, sig: 999 }, '11: altro algoritmo delle firme');
  await again('{non è json', '12: danneggiata');
  await again('null', '12: vuota');
  await again({ ...rec, env: 'x' }, '12: impronta danneggiata');
  await again({ ...rec, env: { v: 1, digest: 5 } }, '12: impronta danneggiata');
  await again({ ...rec, suites: 'x' }, '12: suite danneggiate');
  await again({ ...rec, at: 'ieri' }, '12: data danneggiata');
  // 11: un nuovo algoritmo delle firme (lib/fix.js SIG_VERSION) ⇒ un'altra chiave, la prova di prima non vale
  const FX = require('../lib/fix'); const sv = FX.SIG_VERSION;
  FX.SIG_VERSION = (sv || 1) + 1;
  try { const n = runs; await ATR.baselineAt(repo, head, SUITES, { run }); assert.strictEqual(runs, n + 1, '11: nuovo algoritmo delle firme'); } finally { if (sv === undefined) delete FX.SIG_VERSION; else FX.SIG_VERSION = sv; }
  // 10: integrazione scaduta, del formato precedente, danneggiata
  let iruns = 0;
  const task = { id: 'tsk', worktree: repo };
  const irun = async (r, into, tasks, s, { file: f }) => { iruns++; const res = { ok: true, key: S.combinedKey(head, [{ id: 'tsk', tree: await G.contentTree(repo) }], 'main'), config: S.suitesKey(s), suites: [{ name: 'Test', ok: true, code: 0, tail: '' }], counts: 'v9', at: Date.now() }; S.writeJson(f, res); return res; };
  await ATR.integrate(repo, 'main', task, SUITES, { run: irun });
  assert.strictEqual((await ATR.integrate(repo, 'main', task, SUITES, { run: irun })).cached, true, 'integrazione valida riusata');
  const ifile = path.join(await S.home(repo), 'tests', 'integra-tsk.json');
  const irec = JSON.parse(fs.readFileSync(ifile, 'utf8'));
  assert.ok(irec.env && irec.env.digest && irec.sig, 'impronta e versione delle firme nella prova d\'integrazione');
  const iagain = async (content, why) => { fs.writeFileSync(ifile, typeof content === 'string' ? content : JSON.stringify(content)); const n = iruns; const r = await ATR.integrate(repo, 'main', task, SUITES, { run: irun }); assert.deepStrictEqual([iruns, r.cached], [n + 1, false], why); fs.writeFileSync(ifile, JSON.stringify(irec)); };
  await iagain({ ...irec, at: Date.now() - 8 * 24 * 3600 * 1000 }, '10: integrazione scaduta');
  const { env: ie, sig: is, ...i094 } = irec; void ie; void is;
  await iagain(i094, '11: integrazione della 0.19.4');
  await iagain('[', '12: integrazione danneggiata');
  dep(repo, 2);
  await iagain(irec, '10: integrazione con la dipendenza cambiata');
});

test('M3-13: prova interrotta o incompleta (tempo scaduto, suite mancante, processo non partito): usata per adesso, mai salvata', { timeout: 60000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const head = sh(repo, 'rev-parse', 'main');
  const two = [{ name: 'A', command: 'node t.js' }, { name: 'B', command: 'node t.js' }];
  const cases = [
    [{ name: 'A', ok: false, code: null, timedOut: true, tail: 'tempo scaduto' }, { name: 'B', ok: true, code: 0, tail: '' }],
    [{ name: 'A', ok: true, code: 0, tail: '' }],
    [{ name: 'A', ok: false, code: -1, tail: 'spawn' }, { name: 'B', ok: true, code: 0, tail: '' }],
  ];
  for (const list of cases) {
    let runs = 0;
    const run = async (r, sha) => { runs++; return { baseSha: sha, mergedTree: sh(repo, 'rev-parse', `${sha}^{tree}`), suites: list }; };
    const r1 = await ATR.baselineAt(repo, head, two, { run });
    const r2 = await ATR.baselineAt(repo, head, two, { run });
    assert.deepStrictEqual([runs, r1.cached, r2.cached], [2, false, false], JSON.stringify(list));
  }
});

test('M3-20 (librerie): verifyCommit non autorizza DEV con una prova verde salvata e la dipendenza cambiata; la prova insieme salvata non vale più (ambiente, scadenza)', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const head = sh(repo, 'rev-parse', 'main');
  const ok1 = await ATR.verifyCommit(repo, head, null, SUITES);
  assert.deepStrictEqual([ok1.ok, ok1.kind], [true, 'green']);
  dep(repo, 2);
  const v = await ATR.verifyCommit(repo, head, null, SUITES);
  assert.strictEqual(v.ok, false, 'DEV autorizzato da una prova verde di un altro ambiente');
  // prova insieme (Unisci tutte): verde salvata; poi la dipendenza cambia ⇒ stale per l'ambiente; scaduta ⇒ stale
  dep(repo, 1);
  const wt = (n) => { const d = path.join(path.dirname(repo), n); sh(repo, 'worktree', 'add', '-q', '-b', n, d, 'main'); fs.writeFileSync(path.join(d, `${n}.txt`), n); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', n); return { id: n, title: n, worktree: d, branch: n, base: 'main' }; };
  const tasks = [wt('a1'), wt('b1')];
  const r = await C.combineAndTest(repo, 'main', tasks, SUITES);
  assert.ok(r.ok && r.env && r.env.digest, JSON.stringify({ ok: r.ok, env: r.env }));
  assert.strictEqual((await C.combinedState(repo, 'main', tasks, SUITES)).state, 'fresh');
  dep(repo, 2);
  assert.deepStrictEqual(await C.combinedState(repo, 'main', tasks, SUITES).then(x => [x.state, x.why]), ['stale', 'env']);
  dep(repo, 1);
  const f = path.join(await S.home(repo), 'tests', 'insieme.json');
  const last = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...last, env: undefined }));
  assert.deepStrictEqual(await C.combinedState(repo, 'main', tasks, SUITES).then(x => [x.state, x.why]), ['stale', 'env'], 'prova insieme della 0.19.4');
  fs.writeFileSync(f, JSON.stringify({ ...last, at: Date.now() - 8 * 24 * 3600 * 1000 }));
  assert.deepStrictEqual(await C.combinedState(repo, 'main', tasks, SUITES).then(x => [x.state, x.why]), ['stale', 'expired']);
});

test('M3-18: nessuna informazione sensibile nelle prove salvate: niente valori di variabili d\'ambiente, niente PATH, solo impronte', { timeout: 120000 }, async t => {
  const { root, repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  dep(path.join(repo, 'clienti', 'acme'), 1); // dipendenze in una sottocartella: nel file solo il suo nome nel progetto
  const secretDir = path.join(root, 'percorso-segreto-xyz'); fs.mkdirSync(secretDir);
  const oldPath = process.env.PATH;
  process.env.PATH = secretDir + path.delimiter + oldPath;
  process.env.MAAT_M3_SECRET = 'valore-segreto-123';
  t.after(() => { process.env.PATH = oldPath; delete process.env.MAAT_M3_SECRET; });
  await ATR.baseline(repo, 'main', SUITES);
  const task = { id: 'tsk', worktree: repo };
  await ATR.integrate(repo, 'main', task, SUITES, { run: async (r, into, tasks, s, { file }) => { const res = { ok: true, key: 'k', config: S.suitesKey(s), suites: [{ name: 'Test', ok: true, code: 0, tail: '' }], counts: 'v9' }; S.writeJson(file, res); return res; } });
  const all = files(await S.home(repo));
  assert.ok(all.length >= 2);
  for (const f of all) {
    const txt = fs.readFileSync(f, 'utf8');
    assert.ok(!txt.includes('valore-segreto-123') && !txt.includes('MAAT_M3_SECRET') && !txt.includes('percorso-segreto-xyz') && !txt.includes(oldPath), `${path.basename(f)} contiene dati dell'ambiente`);
    let j = null; try { j = JSON.parse(txt); } catch { /* non è una prova */ }
    if (j && j.env) {
      assert.ok(Object.keys(j.env).every(k => ['digest', 'parts', 'v', 'volatile'].includes(k)), Object.keys(j.env).join());
      for (const k of j.env.volatile || []) assert.match(k, /^[0-9a-f]{12}$/, 'voce volatile: solo un hash');
      for (const [k, v] of Object.entries(j.env.parts)) assert.match(String(v), /^(?:[0-9a-f]{16}|absent)$/, k);
      // le chiavi delle parti: nomi fissi o il nome di una cartella di dipendenze dentro il progetto, mai un percorso assoluto
      for (const k of Object.keys(j.env.parts)) {
        assert.ok(!path.isAbsolute(k) && !k.includes('..') && !k.includes(root) && !k.includes('\\'), `chiave ${k}`);
        assert.ok(['tools', 'runtime', 'deps'].includes(k) || PE.DEP_DIRS.includes(path.posix.basename(k)) || /^[\w.-]+$/.test(k), `chiave ${k}: non una cartella di dipendenze`);
      }
      if (j.env.parts['clienti/acme/node_modules'] === undefined) assert.fail('la sottocartella di dipendenze manca dalle parti: ' + Object.keys(j.env.parts).join());
    }
  }
});

// ---------- l'estensione intera ----------

const lastModel = f => f.posted.filter(m => m.type === 'model').pop().data;
function setup(t, { config = {}, tjs, files: extra = {}, ignore = 'node_modules\n' }) {
  const root = tmp(null);
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, '.gitignore'), ignore);
  fs.writeFileSync(path.join(repo, 't.js'), tjs);
  for (const [f, c] of Object.entries(extra)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), c); }
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true, autoFixTests: true }, config);
  const outText = [];
  f.vscode.window.createOutputChannel = () => ({ appendLine: l => outText.push(String(l) + '\n'), append: l => outText.push(String(l)), show() {}, dispose() {} });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } });
  t.after(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* temporanea */ } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + ' ' + require('child_process').execSync('git rev-parse HEAD', { encoding: 'utf8' }))" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => { const m = lastModel(f); return m && m.projects[0] && m.projects[0].tasks.find(x => x.id === id); };
  const wait = async (ok, what, n = 900) => {
    const stop = waitWatch(what, () => ({ ...panelState(f), runs: runs(), pubs: pubs().length, out: outText.join('').slice(-800) }));
    try { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } } finally { stop(); }
    assert.ok(ok(), what);
  };
  const stays = async (ok, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { assert.ok(ok(), what()); await sleep(100); await refresh(); } assert.ok(ok(), what()); };
  // quante volte sono partiti i test (t.js scrive una riga in questo file a ogni corsa)
  const count = path.join(root, 'corse.txt');
  process.env.MAAT_M3_COUNT = count;
  t.after(() => { delete process.env.MAAT_M3_COUNT; });
  const runs = () => (fs.existsSync(count) ? fs.readFileSync(count, 'utf8').split('\n').filter(Boolean).length : 0);
  return { root, repo, f, answers, refresh, status, log, cmd, pubs, task, wait, stays, runs, out: () => outText.join('') };
}
async function start(E) {
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
// una task che scrive i suoi file; deps: 'link' (node_modules del repository, collegati), 'copy' (una copia sua) o null
async function taskWith(E, title, wfiles, { deps = 'link', stopAt = null, before = null } = {}) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const T = lastModel(E.f).projects[0].tasks.find(x => x.title === title);
  if (stopAt) await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: stopAt });
  E.status(T.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  if (deps === 'link') fs.symlinkSync(path.join(E.repo, 'node_modules'), path.join(T.worktree, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  if (deps === 'copy') fs.cpSync(path.join(E.repo, 'node_modules'), path.join(T.worktree, 'node_modules'), { recursive: true });
  if (before) before(T.worktree);
  for (const [f, c] of Object.entries(wfiles)) fs.writeFileSync(path.join(T.worktree, f), c);
  E.status(T.worktree, { step: 'done', state: 'done' });
  await E.refresh();
  return T;
}
const verdictOf = T => { try { return JSON.parse(fs.readFileSync(path.join(T.worktree, '.maat', 'studio', 'test-verdict.json'), 'utf8')); } catch { return null; } };
// TAP di node --test: «checkout» rosso con lo stesso errore (stessa firma) ovunque fallisca
const TAP = (cond) => `const fs = require('fs');
if (process.env.MAAT_M3_COUNT) fs.appendFileSync(process.env.MAAT_M3_COUNT, 'corsa\\n');
${cond}
console.log('TAP version 13');
console.log('# Subtest: adds'); console.log('ok 1 - adds');
if (good) { console.log('# Subtest: checkout'); console.log('ok 2 - checkout'); console.log('1..2'); console.log('# tests 2'); console.log('# pass 2'); console.log('# fail 0'); process.exit(0); }
console.log('# Subtest: checkout'); console.log('not ok 2 - checkout'); console.log('  ---'); console.log("  failureType: 'testCodeFailure'");
console.log('  error: |-'); console.log('    dependency mismatch'); console.log("  code: 'ERR_ASSERTION'"); console.log("  name: 'AssertionError'"); console.log('  ...');
console.log('1..2'); console.log('# tests 2'); console.log('# pass 1'); console.log('# fail 1'); process.exit(1);
`;
// rosso solo se c'è feature.txt (il file della task) e la dipendenza non vale 1: main resta verde
const FEATURE = TAP("const good = !fs.existsSync('feature.txt') || require('dep') === 1;");
// il valore voluto: 1 su main, quello di want.json con la task
const WANT = TAP("const want = fs.existsSync('want.json') ? JSON.parse(fs.readFileSync('want.json', 'utf8')) : 1; const good = require('dep') === want;");

test('M3-23b, M3-15, M3-14: unione automatica e DEV con una prova valida; nessuna corsa in più ad aggiornare il pannello', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  const n0 = E.runs();
  for (let i = 0; i < 30; i++) await E.refresh();
  assert.strictEqual(E.runs(), n0, '15: corse rifatte ad aggiornare il pannello');
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola: ' + E.out().slice(-2000));
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
  assert.strictEqual(E.pubs()[0], `dev ${sh(E.repo, 'rev-parse', 'main')}`);
  assert.strictEqual(E.runs(), n0, '14: la corsa valida riusata, nessuna riesecuzione');
  const n1 = E.runs();
  for (let i = 0; i < 30; i++) await E.refresh();
  assert.strictEqual(E.runs(), n1, '15: ' + E.out().slice(-3000));
});

test('M3-20 (estensione): corsa verde della task, poi la dipendenza cambia senza modifiche git: niente unione né DEV su quella corsa; i test si rifanno', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  const n0 = E.runs();
  dep(E.repo, 2); // anche nella task (collegata)
  await E.refresh();
  assert.ok(E.task(T.id).lastTest.ok, 'il pannello mostra ancora l\'ultima corsa (verde, storica)');
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => E.runs() > n0 || E.task(T.id).st === 'merged', 'i test si rifanno');
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 6000, () => 'unita o pubblicata con una corsa di un altro ambiente: ' + E.out().slice(-2000));
  assert.match(E.out(), /dopo i test sono cambiati le dipendenze installate o gli strumenti \(node_modules\)/);
});

test('M3-19, M3-5: verdetto «rossi già presenti» e poi la dipendenza cambia (il ramo torna verde, la task resta rossa): niente unione né DEV', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: WANT });
  dep(E.repo, 2); // main rosso (2 ≠ 1)
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Prezzi', { 'want.json': '3\n' }, { stopAt: 'done' });
  await E.wait(() => { const v = verdictOf(T); return !!(v && v.kind === 'preexisting'); }, 'rossi già presenti su main: ' + E.out().slice(-1500));
  dep(E.repo, 1); // main verde, la task (3) resta rossa: il rosso ora è suo
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => { const v = verdictOf(T); return !!(v && v.kind === 'new') || E.task(T.id).st === 'merged'; }, 'confronto rifatto: il rosso è della task');
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 5000, () => 'unita o pubblicata su un verdetto di un altro ambiente: ' + E.out().slice(-2000));
  assert.strictEqual(verdictOf(T).kind, 'new');
  assert.ok(verdictOf(T).baseEnv && verdictOf(T).baseEnv.digest, 'il verdetto registra l\'ambiente della prova di riferimento');
});

test('M3-22: prova d\'integrazione salvata verde, poi la dipendenza del repository cambia: rifatta, rossa per colpa dell\'unione ⇒ niente unione né DEV', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  // la task con le sue dipendenze (copia): la sua corsa resta valida
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { deps: 'copy', stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  // il ramo va avanti: serve la prova d'integrazione, fatta adesso e salvata (verde)
  fs.writeFileSync(path.join(E.repo, 'altro.txt'), 'x\n'); sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'altro');
  const head = sh(E.repo, 'rev-parse', 'main');
  const M = require('../lib/model');
  const req = S.requiredSuites(await M.suitesNow(E.repo));
  const first = await ATR.integrate(E.repo, 'main', E.task(T.id), req);
  assert.ok(first.ok && !first.cached, 'integrazione verde');
  assert.strictEqual((await ATR.integrate(E.repo, 'main', E.task(T.id), req)).cached, true, 'salvata e riusabile');
  dep(E.repo, 2);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => /Prova d'integrazione di «Funzione»/.test(E.out()), 'prova d\'integrazione chiesta');
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 8000, () => 'unita o pubblicata con una prova d\'integrazione di un altro ambiente: ' + E.out().slice(-2000));
  assert.doesNotMatch(E.out(), /prova d'integrazione già fatta su questo codice/);
});

test('M3-23a: DEV dopo «Unisci» confermato da te: ambiente invariato ⇒ DEV parte; dipendenza cambiata dopo i test ⇒ suite rifatte sul commit unito, rosse, DEV non parte', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: FEATURE, config: { autoMerge: false } });
  dep(E.repo, 1);
  await start(E);
  const A = await taskWith(E, 'Prima', { 'prima.txt': 'x\n' });
  await E.wait(() => E.task(A.id).testState === 'fresh' && E.task(A.id).lastTest && E.task(A.id).lastTest.ok, 'verde');
  E.answers.push({ match: /^Unire «Prima» in main/, reply: 'Unisci' });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: A.id });
  await E.wait(() => E.task(A.id).st === 'merged', 'unita');
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato dopo l\'unione manuale');
  const B = await taskWith(E, 'Seconda', { 'feature.txt': 'x\n' });
  await E.wait(() => E.task(B.id).testState === 'fresh' && E.task(B.id).lastTest && E.task(B.id).lastTest.ok, 'verde');
  dep(E.repo, 2);
  E.answers.push({ match: /^Unire «Seconda» in main/, reply: 'Unisci' });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: B.id });
  await E.wait(() => E.task(B.id).st === 'merged', 'unita');
  await E.wait(() => /Prova del commit unito/.test(E.out()) || E.pubs().length > 1, 'suite rifatte sul commit unito: ' + E.out().slice(-1500));
  await sleep(1500);
  assert.strictEqual(E.pubs().length, 1, 'DEV pubblicato con una corsa di un altro ambiente: ' + E.pubs().join(' | '));
});

test('M3-16 (revisione 3, cicli 2 e 3): i test stessi cambiano le dipendenze a ogni corsa (un generatore che riscrive node_modules/dep): la prima volta una corsa in più conferma che è la suite a cambiarle, poi la task si unisce da sola e va su DEV; la task dopo, senza corse in più', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: TAP(`fs.writeFileSync('node_modules/dep/index.js', 'module.exports = 1; // ' + Date.now() + Math.random() + '\\n');
const good = true;`) });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Generata', { 'generata.txt': 'x\n' }, { stopAt: 'dev' });
  await E.wait(() => E.task(T.id).st === 'merged' || E.f.shown.some(s => /cambia ancora|non registra l'ambiente/.test(String(s))), 'esito: ' + E.out().slice(-2000));
  assert.strictEqual(E.task(T.id).st, 'merged', 'non unita: ' + E.f.shown.join(' | '));
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato: ' + E.out().slice(-2000));
  assert.strictEqual(E.runs(), 2, 'la prima volta: una corsa in più, che conferma le voci volatili');
  // la conferma resta: la task dopo si unisce con una corsa sola
  const U = await taskWith(E, 'Generata due', { 'generata2.txt': 'x\n' }, { stopAt: 'dev' });
  await E.wait(() => E.task(U.id).st === 'merged', 'seconda unita: ' + E.f.shown.join(' | '));
  await E.wait(() => E.pubs().length === 2, 'DEV di nuovo');
  assert.strictEqual(E.runs(), 3, 'corse in più per la seconda task');
});

// ---------- revisione 3 (ciclo 1) ----------

// un ambiente tox come lo lascia tox 4: .tox/<env> con pyvenv.cfg, interprete e site-packages; tmp/ e log/ che tox
// azzera a ogni corsa
function toxEnv(dir, env = 'py') {
  const e = path.join(dir, '.tox', env);
  fs.mkdirSync(path.join(e, 'lib', 'python3.11', 'site-packages', 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(e, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(e, 'pyvenv.cfg'), 'home = /usr/bin\nversion = 3.11.4\n');
  fs.writeFileSync(path.join(e, 'lib', 'python3.11', 'site-packages', 'pkg', '__init__.py'), 'X = 1\n');
  return e;
}
const TOX_RESET = `for (const d of ['.tox/py/tmp', '.tox/py/log']) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
fs.writeFileSync('.tox/py/log/1-commands[0].log', String(Date.now() + Math.random()));`;

test('R3-D1 (librerie): .tox: tmp/ e log/ rigenerati a ogni corsa e la prima corsa che li crea non cambiano l\'impronta; l\'ambiente vero (site-packages, pyvenv.cfg) sì', { timeout: 60000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  const f0 = await fp();
  // prima corsa «alla tox» senza ambiente vero: crea solo tmp/ e log/
  fs.mkdirSync(path.join(repo, '.tox', 'py', 'tmp'), { recursive: true }); fs.mkdirSync(path.join(repo, '.tox', 'py', 'log'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tox', '.pkg', 'tmp'), { recursive: true });
  assert.strictEqual((await fp()).digest, f0.digest, 'tmp/ e log/ creati dalla prima corsa');
  const e = toxEnv(repo);
  const f1 = await fp();
  assert.deepStrictEqual(PE.compare(PE.brief(f0), f1).changed, ['.tox'], 'ambiente tox installato');
  await sleep(20);
  for (const d of ['tmp', 'log']) { fs.rmSync(path.join(e, d), { recursive: true, force: true }); fs.mkdirSync(path.join(e, d)); }
  fs.writeFileSync(path.join(e, 'log', '1-commands[0].log'), 'x');
  fs.rmSync(path.join(repo, '.tox', '.pkg'), { recursive: true, force: true }); fs.mkdirSync(path.join(repo, '.tox', '.pkg', 'tmp'), { recursive: true });
  assert.strictEqual((await fp()).digest, f1.digest, 'tmp/, log/ e .pkg/ rigenerati da tox');
  fs.writeFileSync(path.join(e, 'lib', 'python3.11', 'site-packages', 'pkg', '__init__.py'), 'X = 2\n');
  assert.deepStrictEqual(PE.compare(PE.brief(f1), await fp()).changed, ['.tox'], 'pacchetto dell\'ambiente tox cambiato');
});

test('R3-D1 (prove combinate): suite «alla tox» con il .tox del repository collegato: la prova non risulta cambiata durante la corsa, si salva e si riusa', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': `const fs = require('fs');\n${TOX_RESET}\n` });
  toxEnv(repo);
  const a = await ATR.baseline(repo, 'main', SUITES);
  assert.strictEqual(a.suites[0].ok, true, a.suites[0].tail);
  assert.ok(!a.envMoved, 'ambiente «cambiato durante la prova» per le sole cartelle di lavoro di tox');
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, true);
});

test('R3-D1 (estensione): suite «alla tox» (azzera .tox/py/tmp e log a ogni corsa), con e senza ambiente installato: si unisce da sola e va su DEV', { timeout: 300000 }, async t => {
  for (const withEnv of [false, true]) {
    const E = setup(t, { tjs: TAP(`${TOX_RESET}\nconst good = true;`), ignore: 'node_modules\n.tox\n' });
    await start(E);
    const T = await taskWith(E, withEnv ? 'ToxEnv' : 'ToxVerde', { 'feature.txt': 'x\n' }, { deps: null, stopAt: 'dev', before: wt => { if (withEnv) toxEnv(wt); } });
    await E.wait(() => E.task(T.id).st === 'merged' || E.f.shown.some(s => /ambiente cambia ancora|non registra l'ambiente/.test(String(s))), 'esito: ' + E.out().slice(-1500));
    assert.strictEqual(E.task(T.id).st, 'merged', 'non unita: ' + E.f.shown.map(String).filter(s => /Tox|ambiente/.test(s)).join(' | '));
    await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
    assert.ok(E.runs() <= 1, `corse: ${E.runs()}`);
  }
});

test('R3-D2 (librerie): cartelle di dipendenze nelle sottocartelle (app/, packages/x, modules/app/apps/web) entrano nell\'impronta; non nelle cartelle di sorgenti', { timeout: 60000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  for (const d of ['app', 'packages/x', 'modules/app/apps/web']) dep(path.join(repo, ...d.split('/')), 1);
  fs.mkdirSync(path.join(repo, 'packages', 'x', '.venv'), { recursive: true }); fs.writeFileSync(path.join(repo, 'packages', 'x', '.venv', 'pyvenv.cfg'), 'version = 3.11\n');
  const f0 = await fp();
  for (const k of ['app/node_modules', 'packages/x/node_modules', 'packages/x/.venv', 'modules/app/apps/web/node_modules']) assert.match(String(f0.parts[k]), /^[0-9a-f]{16}$/, k + ' ' + JSON.stringify(f0.parts));
  await sleep(20);
  dep(path.join(repo, 'app'), 2);
  assert.deepStrictEqual(PE.compare(PE.brief(f0), await fp()).changed, ['app/node_modules']);
  const f1 = await fp();
  dep(path.join(repo, 'modules', 'app', 'apps', 'web'), 3);
  assert.deepStrictEqual(PE.compare(PE.brief(f1), await fp()).changed, ['modules/app/apps/web/node_modules']);
  // un file di stato del gestore nella sottocartella
  const f2 = await fp();
  fs.writeFileSync(path.join(repo, 'packages', 'x', 'node_modules', '.package-lock.json'), '{"lockfileVersion":3,"x":1}\n');
  assert.deepStrictEqual(PE.compare(PE.brief(f2), await fp()).changed, ['packages/x/node_modules']);
  // dentro src/ (fixture dei test, non dipendenze installate): non si entra
  const f3 = await fp();
  dep(path.join(repo, 'src', 'fixture'), 1);
  assert.strictEqual((await fp()).digest, f3.digest);
});

test('R3-D2 (estensione): node_modules in app/ (usato da app/t.js): corsa verde, poi la dipendenza cambia ⇒ niente unione né DEV su quella corsa', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: "require('./app/t.js');\n", files: { 'app/t.js': FEATURE } }); // require('dep') da app/ ⇒ app/node_modules
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { deps: null, stopAt: 'done', before: wt => dep(path.join(wt, 'app'), 1) });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola: ' + E.out().slice(-1500));
  const n0 = E.runs();
  dep(path.join(T.worktree, 'app'), 2);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => E.runs() > n0 || E.task(T.id).st === 'merged', 'i test si rifanno (o unita)');
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 6000, () => 'unita/pubblicata con una corsa di un altro ambiente (app/node_modules): ' + E.out().slice(-1500));
  assert.match(E.out(), /\(app\/node_modules\)/);
});

test('R3-lock, D3: l\'ambiente della task cambia durante la prova d\'integrazione: la lettura subito prima dei lucchetti lo vede, niente unione su quella corsa; i test si rifanno (non un avviso fermo) e poi si unisce', { timeout: 240000 }, async t => {
  // nella cartella della prova combinata il test riscrive la dipendenza della task (copia sua): la prova d'integrazione
  // resta valida per il repository, la corsa della task no
  const E = setup(t, { tjs: TAP("if (process.cwd().includes('maat-studio-insieme') && process.env.MAAT_M3_TASKDEP) fs.writeFileSync(process.env.MAAT_M3_TASKDEP, 'module.exports = 1; // ' + Date.now() + '\\n');\nconst good = true;") });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Lucchetto', { 'feature.txt': 'x\n' }, { deps: 'copy', stopAt: 'done' });
  process.env.MAAT_M3_TASKDEP = path.join(T.worktree, 'node_modules', 'dep', 'index.js');
  t.after(() => { delete process.env.MAAT_M3_TASKDEP; });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  fs.writeFileSync(path.join(E.repo, 'altro.txt'), 'x\n'); sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'altro');
  const head = sh(E.repo, 'rev-parse', 'main');
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  const again = /«Lucchetto»: dopo i test sono cambiati le dipendenze installate o gli strumenti \(node_modules\)\. Rifaccio i test/;
  await E.wait(() => again.test(E.out()) || E.task(T.id).st === 'merged' || E.f.shown.some(s => /non unita da sola/.test(String(s))), 'esito: ' + E.out().slice(-1500));
  assert.ok(again.test(E.out()), 'i test non si rifanno: ' + E.f.shown.join(' | ') + ' ' + E.out().slice(-1500));
  // la prima corsa (ambiente di prima) non ha unito niente; quella rifatta nell'ambiente di adesso sì
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'unita con l\'ambiente della task cambiato durante la prova');
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo i test rifatti: ' + E.out().slice(-1500));
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
});

test('R3-perf: flusso normale con due suite (verdi, unione automatica e DEV): l\'impronta letta alla fine di una suite vale per l\'inizio della successiva; nessuna lettura sotto i lucchetti; nessuna ad aggiornare il pannello', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testSuites: [{ name: 'Uno', command: 'node t.js' }, { name: 'Due', command: 'node t.js --due' }] });
  await E.refresh();
  // le impronte complete calcolate, e quante mentre il ramo principale è sotto lucchetto (l'unione: check, mergeTaskNow)
  let calls = 0, locked = 0; const orig = PE.fingerprint;
  PE.fingerprint = function (...a) {
    calls++;
    const lim = Error.stackTraceLimit; Error.stackTraceLimit = 80;
    if (/at (async )?(check|mergeTaskNow|mergeTask) \(/.test(String(new Error().stack))) locked++;
    Error.stackTraceLimit = lim;
    return orig.apply(this, a);
  };
  t.after(() => { PE.fingerprint = orig; });
  const c0 = calls;
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok && E.runs() >= 2, 'verdi: ' + E.out().slice(-1500));
  await sleep(300);
  const run = calls - c0;
  assert.ok(run <= 3, `impronte per due suite: ${run} (prima e dopo la prima, dopo la seconda)`);
  const a = calls;
  for (let i = 0; i < 30; i++) await E.refresh();
  assert.strictEqual(calls - a, 0, 'impronte calcolate ad aggiornare il pannello');
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => E.task(T.id).st === 'merged', 'unita: ' + E.out().slice(-1500));
  await E.wait(() => E.pubs().length === 1, 'DEV: ' + E.out().slice(-2500));
  assert.strictEqual(locked, 0, 'impronte lette sotto i lucchetti dell\'unione');
  assert.strictEqual(E.runs(), 2, 'test rifatti');
});

// revisione 2: l'ambiente che cambia in un punto preciso della decisione (una funzione di git intercettata una volta)
function hookOnce(t, obj, name, inside, act) {
  const orig = obj[name];
  const h = { fired: false };
  obj[name] = function (...a) {
    if (!h.fired) {
      const lim = Error.stackTraceLimit; Error.stackTraceLimit = 80;
      const stack = String(new Error().stack); Error.stackTraceLimit = lim;
      if (inside.test(stack)) { h.fired = true; act(); }
    }
    return orig.apply(this, a);
  };
  t.after(() => { obj[name] = orig; });
  return h;
}

test('R2-F, D3: dipendenze cambiate durante le prime verifiche di git dell\'unione automatica (prima della lettura dell\'ambiente): i test si rifanno (non un avviso fermo), niente unione su quella corsa', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { deps: 'copy', stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  const h = hookOnce(t, G, 'foreignCommits', /at (async )?(mergeCheck|autoMerge) \(/, () => dep(T.worktree, 2));
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => /«Funzione»: dopo i test sono cambiati .*Rifaccio i test/.test(E.out()) || E.task(T.id).st === 'merged' || E.f.shown.some(s => /non unita da sola/.test(String(s))), 'esito: ' + E.out().slice(-1500));
  assert.ok(h.fired);
  assert.match(E.out(), /«Funzione»: dopo i test sono cambiati le dipendenze installate o gli strumenti \(node_modules\)\. Rifaccio i test/);
  // rifatti con dep 2: rossi, niente unione né DEV
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 5000, () => 'unita: ' + E.out().slice(-1500));
});

test('R2-C: dipendenze cambiate dopo l\'ultima lettura, durante la simulazione dell\'unione (sotto i lucchetti): l\'unione resta, DEV non parte da solo', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  const h = hookOnce(t, G, 'simulateMerge', /at (async )?mergeTaskNow \(/, () => dep(E.repo, 2)); // collegata: anche nella task
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => E.task(T.id).st === 'merged', 'unita: ' + E.out().slice(-1500));
  assert.ok(h.fired, 'simulazione dell\'unione non intercettata');
  await E.wait(() => /sono cambiati mentre «Funzione» si univa: DEV non parte da solo/.test(E.out()) || E.pubs().length > 0, 'esito di DEV');
  await sleep(2000); await E.refresh();
  assert.strictEqual(E.pubs().length, 0, 'DEV pubblicato con una prova di un altro ambiente: ' + E.pubs().join(' | '));
});

// ---------- revisione 3 (ciclo 2) ----------
// tox 4 a ogni corsa: azzera tmp/ e log/ e reinstalla il pacchetto del progetto (install_package: pip install
// --force-reinstall --no-deps <sdist>): pip toglie e riscrive proj/ e proj-0.1.dist-info/ in site-packages
const PIP_REINSTALL = `{ const sp = '.tox/py/lib/python3.11/site-packages';
for (const d of ['proj', 'proj-0.1.dist-info']) fs.rmSync(sp + '/' + d, { recursive: true, force: true });
fs.mkdirSync(sp + '/proj', { recursive: true }); fs.writeFileSync(sp + '/proj/__init__.py', 'X = 1\\n');
fs.mkdirSync(sp + '/proj-0.1.dist-info', { recursive: true }); fs.writeFileSync(sp + '/proj-0.1.dist-info/METADATA', 'Name: proj\\n'); }`;
function toxWithProj(wt) {
  const e = toxEnv(wt);
  const sp = path.join(e, 'lib', 'python3.11', 'site-packages');
  fs.mkdirSync(path.join(sp, 'proj'), { recursive: true }); fs.writeFileSync(path.join(sp, 'proj', '__init__.py'), 'X = 1\n');
  fs.mkdirSync(path.join(sp, 'proj-0.1.dist-info'), { recursive: true }); fs.writeFileSync(path.join(sp, 'proj-0.1.dist-info', 'METADATA'), 'Name: proj\n');
}
test('R3c2-D1 tox (estensione): suite tox predefinita (reinstalla il pacchetto del progetto a ogni corsa), verde: si unisce da sola e va su DEV', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: TAP(`${TOX_RESET}\n${PIP_REINSTALL}\nconst good = true;`), ignore: 'node_modules\n.tox\n' });
  await start(E);
  const T = await taskWith(E, 'ToxPkg', { 'feature.txt': 'x\n' }, { deps: null, stopAt: 'dev', before: wt => toxWithProj(wt) });
  await E.wait(() => E.task(T.id).st === 'merged' || E.f.shown.some(s => /ambiente cambia ancora|non registra l'ambiente/.test(String(s))), 'esito: ' + E.out().slice(-1500));
  assert.strictEqual(E.task(T.id).st, 'merged', 'non unita: ' + E.f.shown.map(String).filter(s => /ToxPkg|ambiente/.test(s)).join(' | ') + ` · corse: ${E.runs()}`);
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
});
test('R3c2-D1 tox (libreria): baseline con suite tox predefinita: la prova si salva e si riusa', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': `const fs = require('fs');\n${TOX_RESET}\n${PIP_REINSTALL}\n` });
  toxWithProj(repo);
  // la prima volta: reinstallazione non ancora confermata ⇒ una corsa in più, subito, che la conferma
  let runs = 0; const run = (...a) => { runs++; return C.combineAndTest(...a); };
  const a = await ATR.baseline(repo, 'main', SUITES, { run });
  assert.strictEqual(a.suites[0].ok, true, a.suites[0].tail);
  assert.ok(!a.envMoved, 'ambiente «cambiato durante la prova» per la sola reinstallazione del pacchetto del progetto, confermata');
  assert.strictEqual(runs, 2, 'una corsa in più, una volta'); runs = 0;
  fs.writeFileSync(path.join(repo, 'altro.txt'), 'x\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'altro');
  assert.ok(!(await ATR.baseline(repo, 'main', SUITES, { run })).envMoved);
  assert.strictEqual(runs, 1, 'confermata: niente corse in più');
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, true, 'prova non riusata');
});
test('R3c2-D1 tox, Unisci a mano (estensione): «Unisci» confermato da te, suite tox predefinita verde (tox anche nel repository): DEV parte', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: TAP(`${TOX_RESET}\n${PIP_REINSTALL}\nconst good = true;`), config: { autoMerge: false }, ignore: 'node_modules\n.tox\n' });
  toxWithProj(E.repo);
  await start(E);
  const A = await taskWith(E, 'ToxMan', { 'prima.txt': 'x\n' }, { deps: null, before: wt => toxWithProj(wt) });
  await E.wait(() => E.task(A.id).testState === 'fresh' && E.task(A.id).lastTest && E.task(A.id).lastTest.ok, 'verde');
  E.answers.push({ match: /^Unire «ToxMan» in main/, reply: 'Unisci' });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: A.id });
  await E.wait(() => E.task(A.id).st === 'merged', 'unita');
  await E.wait(() => E.pubs().length === 1 || E.f.shown.some(s => /DEV non parte da solo/.test(String(s))), 'esito DEV');
  assert.strictEqual(E.pubs().length, 1, 'DEV non partito: ' + E.f.shown.map(String).filter(s => /DEV/.test(s)).join(' | ') + ' ' + (E.out().match(/Prova del commit unito:[^\n]*/) || [''])[0]);
});

test('R3c2-D1 (principio): le voci cambiate durante la corsa sono volatili per quella prova; un cambiamento fuori dalla corsa, fra la prova e la decisione, la invalida ancora (anche in una sottocartella)', { timeout: 120000 }, async t => {
  // la corsa rigenera node_modules/gen (come prisma generate); dep no
  const { repo } = repoWith(t, { 't.js': "const fs = require('fs');\nfs.rmSync('node_modules/gen', { recursive: true, force: true }); fs.mkdirSync('node_modules/gen', { recursive: true }); fs.writeFileSync('node_modules/gen/index.js', 'module.exports = ' + Date.now() + ';\\n');\nprocess.exit(require('dep') === 1 ? 0 : 1);\n" });
  dep(repo, 1);
  // prima corsa: gen cambiato durante la corsa, non ancora confermato ⇒ la prova non vale (forse da fuori) e si rifà
  // subito; nella seconda cambiano ancora le stesse voci ⇒ è la prova a cambiarle: volatili confermate, si salva
  let runs = 0; const run = (...x) => { runs++; return C.combineAndTest(...x); };
  const a = await ATR.baseline(repo, 'main', SUITES, { run });
  assert.strictEqual(runs, 2, 'una corsa in più, la prima volta');
  assert.strictEqual(a.suites[0].ok, true, a.suites[0].tail);
  assert.ok(!a.envMoved && a.env && a.env.volatile && a.env.volatile.length, 'voci volatili registrate: ' + JSON.stringify(a.env));
  assert.ok(a.env.volatile.every(k => /^[0-9a-f]{12}$/.test(k)), 'solo hash');
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, true, 'riusata: la rigenerazione non conta');
  fs.writeFileSync(path.join(repo, 'node_modules', 'gen', 'index.js'), 'module.exports = 0;\n');
  assert.strictEqual((await ATR.baseline(repo, 'main', SUITES)).cached, true, 'la voce volatile resta ignorata');
  // il caso dell'audit: dep 1 → 2 fuori dalla corsa ⇒ rifatta, rossa
  dep(repo, 2);
  const c = await ATR.baseline(repo, 'main', SUITES);
  assert.deepStrictEqual([c.cached, c.stale, c.suites[0].ok], [false, 'env', false]);
  // lo stesso in una sottocartella, sull'impronta: app/node_modules/gen rigenerato durante la corsa, poi dep 1 → 2
  dep(path.join(repo, 'app'), 1); dep(path.join(repo, 'app'), 1);
  const regen = () => { const d = path.join(repo, 'app', 'node_modules', 'gen'); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'index.js'), String(Math.random())); };
  regen();
  const vf = path.join(tmp(t), 'volatili.json');
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  const f0 = await fp();
  await sleep(20); regen();
  const f1 = await fp();
  assert.strictEqual(PE.settle(vf, 'S', ['S'], f0, f1).env, null, 'prima volta: in attesa');
  // la corsa che conferma parte da un'impronta letta dopo l'attesa (revisione 3, ciclo 15)
  const f2 = await fp();
  await sleep(20); regen();
  const b = PE.settle(vf, 'S', ['S'], f2, await fp()).env;
  assert.ok(b && b.volatile.length === 1, JSON.stringify(b));
  regen();
  assert.ok(PE.compare(b, await PE.fingerprint(repo, { commands: ['node t.js'] })).ok, 'rigenerata ancora: non conta');
  dep(path.join(repo, 'app'), 2);
  assert.deepStrictEqual(PE.compare(b, await PE.fingerprint(repo, { commands: ['node t.js'] })).changed, ['app/node_modules']);
});

test('R3c2-D1 (estensione): la corsa della task rigenera una dipendenza (volatile); poi dep cambia fuori dalla corsa: niente unione né DEV su quella corsa', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: TAP("fs.rmSync('node_modules/gen', { recursive: true, force: true }); fs.mkdirSync('node_modules/gen', { recursive: true }); fs.writeFileSync('node_modules/gen/index.js', String(Date.now()));\nconst good = !fs.existsSync('feature.txt') || require('dep') === 1;") });
  dep(E.repo, 1);
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'verde da sola');
  // una seconda corsa conferma gen come volatile (la prima la lascia in attesa)
  const n1 = E.runs();
  await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id });
  await E.wait(() => E.runs() > n1 && E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'rifatta, verde');
  const n0 = E.runs();
  dep(E.repo, 2);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => E.runs() > n0 || E.task(T.id).st === 'merged', 'i test si rifanno');
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 5000, () => 'unita con una corsa di un altro ambiente: ' + E.out().slice(-1500));
  assert.match(E.out(), /dopo i test sono cambiati le dipendenze installate o gli strumenti \(node_modules\)/);
});

test('R3c2-D2 (prestazioni): gli strumenti guardati sono quelli delle suite (npm ⇒ node); un comando sconosciuto (make, uno script) guarda tutti quelli noti', { timeout: 60000 }, async t => {
  const { root, repo } = repoWith(t, { 't.js': REPRO });
  const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
  const win = process.platform === 'win32';
  const py = path.join(bin, win ? 'python.cmd' : 'python');
  const write = v => { fs.writeFileSync(py + '.n', win ? `@rem ${v}\r\n` : `#!/bin/sh\n# ${v}\n`); fs.chmodSync(py + '.n', 0o755); fs.renameSync(py + '.n', py); };
  write(1);
  const oldPath = process.env.PATH;
  process.env.PATH = bin + path.delimiter + oldPath;
  t.after(() => { process.env.PATH = oldPath; });
  const node0 = await PE.fingerprint(repo, { commands: ['npm test'] });
  const make0 = await PE.fingerprint(repo, { commands: ['make test'] });
  const pyt0 = await PE.fingerprint(repo, { commands: ['cd api && pytest -q'] });
  await sleep(20); write(2);
  assert.strictEqual((await PE.fingerprint(repo, { commands: ['npm test'] })).digest, node0.digest, 'npm test non usa python');
  assert.deepStrictEqual(PE.compare(PE.brief(make0), await PE.fingerprint(repo, { commands: ['make test'] })).changed, ['tools']);
  assert.deepStrictEqual(PE.compare(PE.brief(pyt0), await PE.fingerprint(repo, { commands: ['cd api && pytest -q'] })).changed, ['tools'], 'pytest ⇒ python');
});

test('R3c2-D2 (prestazioni): «Unisci tutte» con la prova insieme verde: l\'impronta per la prova insieme si legge prima di prendere il ramo principale, non sotto il suo lucchetto', { timeout: 240000 }, async t => {
  const E = setup(t, { tjs: FEATURE, config: { autoTests: false, autoMerge: false } });
  dep(E.repo, 1);
  await start(E);
  const A = await taskWith(E, 'Uno', { 'uno.txt': 'x\n' });
  const B = await taskWith(E, 'Due', { 'due.txt': 'x\n' });
  for (const T of [A, B]) await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id });
  await E.wait(() => [A, B].every(T => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok), 'verdi');
  let locked = 0; const orig = PE.fingerprintAll || null, origOne = PE.fingerprint;
  const spy = fn => function (...a) { const lim = Error.stackTraceLimit; Error.stackTraceLimit = 80; if (/withMainLock/.test(String(new Error().stack))) locked++; Error.stackTraceLimit = lim; return fn.apply(this, a); };
  if (orig) PE.fingerprintAll = spy(orig);
  PE.fingerprint = spy(origOne);
  t.after(() => { if (orig) PE.fingerprintAll = orig; PE.fingerprint = origOne; });
  E.answers.push({ match: /^Unire 2 task/, reply: 'Prova insieme, poi unisci' }, { match: /^Unire 2 task/, reply: 'Unisci tutte' }, { match: /^Unite in /, reply: undefined });
  await E.f.send({ type: 'action', action: 'mergeAll', project: E.repo });
  await E.wait(() => E.task(A.id).st === 'merged' && E.task(B.id).st === 'merged', 'unite: ' + E.f.shown.join(' | '));
  assert.strictEqual(locked, 0, 'impronte lette sotto il lucchetto del ramo principale');
});

// ---------- revisione 3 (ciclo 3) ----------
// due suite: la prima non tocca le dipendenze, la seconda è tox (reinstalla il pacchetto del progetto a ogni corsa)
test('R3c3-2suite (estensione): suite «Uno» (node) poi «Tox» (reinstalla il pacchetto): si unisce da sola e va su DEV', { timeout: 300000 }, async t => {
  const tjs = TAP(`if (process.argv.includes('--tox')) { ${TOX_RESET}\n${PIP_REINSTALL} }\nconst good = true;`);
  const E = setup(t, { tjs, ignore: 'node_modules\n.tox\n' });
  await start(E);
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testSuites: [{ name: 'Uno', command: 'node t.js' }, { name: 'Tox', command: 'node t.js --tox' }] });
  await E.refresh();
  const T = await taskWith(E, 'Due', { 'feature.txt': 'x\n' }, { deps: null, stopAt: 'dev', before: wt => toxWithProj(wt) });
  await E.wait(() => E.task(T.id).st === 'merged' || E.f.shown.some(s => /ambiente cambia ancora|non registra l'ambiente|non unita/.test(String(s))), 'esito: ' + E.out().slice(-1500), 1600);
  const msgs = (E.out().match(/[^\n]*(cambiati|ambiente)[^\n]*/g) || []).slice(0, 6).join(' | ');
  assert.strictEqual(E.task(T.id).st, 'merged', 'non unita: ' + E.f.shown.map(String).filter(s => /Due|ambiente/.test(s)).join(' | ') + ` · corse: ${E.runs()} · ${msgs}`);
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
  console.log('# C3R3 corse', E.runs());
  assert.ok(E.runs() <= 4, `un solo giro in più (le due suite), non ${E.runs()} corse`);
});
test('R3c3-2suite-inv (estensione): ordine inverso «Tox» poi «Uno»', { timeout: 300000 }, async t => {
  const tjs = TAP(`if (process.argv.includes('--tox')) { ${TOX_RESET}\n${PIP_REINSTALL} }\nconst good = true;`);
  const E = setup(t, { tjs, ignore: 'node_modules\n.tox\n' });
  await start(E);
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testSuites: [{ name: 'Tox', command: 'node t.js --tox' }, { name: 'Uno', command: 'node t.js' }] });
  await E.refresh();
  const T = await taskWith(E, 'Inv', { 'feature.txt': 'x\n' }, { deps: null, stopAt: 'dev', before: wt => toxWithProj(wt) });
  await E.wait(() => E.task(T.id).st === 'merged' || E.f.shown.some(s => /ambiente cambia ancora|non registra l'ambiente|non unita/.test(String(s))), 'esito: ' + E.out().slice(-1500), 1600);
  assert.strictEqual(E.task(T.id).st, 'merged', 'non unita: ' + E.f.shown.map(String).filter(s => /Inv|ambiente/.test(s)).join(' | ') + ` · corse: ${E.runs()}`);
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
  console.log('# C3R3 corse', E.runs());
  assert.ok(E.runs() <= 4, `un solo giro in più (le due suite), non ${E.runs()} corse`);
});

// una dipendenza cambiata da un altro (tu, un'altra finestra, npm in un terminale) MENTRE la corsa della task gira:
// non l'ha cambiata la corsa; la corsa ha caricato dep 1 (verde), adesso dep vale 2 (con la task: rosso)
const SLOW = TAP("const v = require('dep'); const t0 = Date.now(); while (Date.now() - t0 < 2500) {} const good = !fs.existsSync('feature.txt') || v === 1;");
test('R3c3-conc (estensione): dipendenza cambiata da fuori durante la corsa della task: niente unione né DEV su quella corsa', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: SLOW });
  dep(E.repo, 1);
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  let fired = false;
  const iv = setInterval(() => { if (!fired && E.runs() >= 1) { fired = true; setTimeout(() => dep(E.repo, 2), 700); } }, 20);
  t.after(() => clearInterval(iv));
  const T = await taskWith(E, 'Conc', { 'feature.txt': 'x\n' }, { stopAt: 'dev' });
  await E.wait(() => fired && E.task(T.id).lastTest && E.task(T.id).testState === 'fresh', 'prima corsa', 1600);
  await E.stays(() => E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, 8000, () => `unita/pubblicata con dep cambiata durante la corsa (corse ${E.runs()}, dep ora ${fs.readFileSync(path.join(E.repo, 'node_modules', 'dep', 'index.js'), 'utf8').trim()}): ` + E.out().slice(-800));
  console.log('# C3R3-conc corse', E.runs());
});

test('R3c3-conc (libreria): dipendenza cambiata da fuori durante la prova di riferimento: la prova non vale e non si salva; rifatta, vale con l\'ambiente nuovo (rossa)', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const head = sh(repo, 'rev-parse', 'main');
  // la corsa dice verde (dep 1 caricato), ma intanto qualcuno porta dep a 2
  // la seconda corsa (vera) vede dep 2
  let runs = 0;
  const during = async (r, sha, ...x) => { if (++runs > 1) return C.combineAndTest(r, sha, ...x); dep(repo, 2); return { baseSha: sha, mergedTree: sh(repo, 'rev-parse', `${sha}^{tree}`), suites: [{ name: 'Test', ok: true, code: 0, tail: '' }] }; };
  const m = await ATR.baselineAt(repo, head, SUITES, { run: during });
  assert.strictEqual(runs, 2, 'la prova verde fatta mentre dep cambiava non si rifà');
  assert.strictEqual(m.suites[0].ok, false, 'cambio da fuori durante la corsa nascosto come volatile: verde con dep 2');
  assert.ok(!m.envMoved && m.env && !(m.env.volatile || []).length, 'dep non è volatile: ' + JSON.stringify(m.env));
  const v = await ATR.verifyCommit(repo, head, null, SUITES);
  assert.strictEqual(v.ok, false, 'DEV autorizzato con la prova verde fatta mentre dep cambiava');
  assert.strictEqual((await ATR.baselineAt(repo, head, SUITES)).cached, true);
  dep(repo, 1);
  assert.strictEqual((await ATR.baselineAt(repo, head, SUITES)).cached, false, 'dep confermata volatile: il cambio da fuori non si vedrebbe più');
});

test('R3c3-2suite (libreria): prova di riferimento con «Uno» e «Tox» (reinstalla il pacchetto), nei due ordini: si salva, si riusa; un cambio fuori dalla corsa la invalida', { timeout: 180000 }, async t => {
  for (const inv of [false, true]) {
    const { repo } = repoWith(t, { 't.js': `const fs = require('fs');\nif (process.argv.includes('--tox')) { ${TOX_RESET}\n${PIP_REINSTALL} }\nprocess.exit(require('dep') === 1 ? 0 : 1);\n` });
    fs.appendFileSync(path.join(repo, '.gitignore'), '.tox\n');
    dep(repo, 1); toxWithProj(repo);
    const two = [{ name: 'Uno', command: 'node t.js' }, { name: 'Tox', command: 'node t.js --tox' }];
    const suites = inv ? two.reverse() : two;
    const a = await ATR.baseline(repo, 'main', suites);
    assert.ok(!a.envMoved && a.suites.every(x => x.ok), `${inv ? 'inverso' : 'diretto'}: ` + JSON.stringify(a.suites.map(x => [x.name, x.ok])) + ' ' + JSON.stringify(a.env));
    assert.strictEqual((await ATR.baseline(repo, 'main', suites)).cached, true, `${inv ? 'inverso' : 'diretto'}: riusata`);
    dep(repo, 2);
    const c = await ATR.baseline(repo, 'main', suites);
    assert.deepStrictEqual([c.cached, c.stale], [false, 'env'], `${inv ? 'inverso' : 'diretto'}: dep cambiata fuori dalla corsa`);
  }
});

// ---------- revisione 3 (ciclo 4): voci in attesa solo nel loro giro; scadenza per voce ----------
// R4-A (librerie): una voce «in attesa» della chiave della prova (prova insieme, o prova di riferimento/integrazione con
// due corse mosse) è esclusa dalle corse dei test della task (pendingOthers): un cambio della dipendenza DOPO la corsa
// della task, fuori da ogni corsa, non invalida più la corsa.
test('R3c4-A (libreria): voce in attesa della prova insieme ⇒ la corsa della task la ignora per sempre', { timeout: 120000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const suites = [{ name: 'Uno', command: 'node t.js' }];
  const vf = path.join(await S.home(repo), 'tests', 'volatili.json');
  const fp = () => PE.fingerprint(repo, { commands: suites.map(s => s.command) });
  // prova insieme: durante la corsa qualcuno reinstalla dep (stessa versione, file riscritto)
  const e0 = await fp(); await sleep(30); dep(repo, 1); const e1 = await fp();
  const st = PE.settle(vf, `prova\n${S.suitesKey(suites)}`, suites.map(S.suiteKey), e0, e1);
  assert.strictEqual(st.env, null, 'prova insieme non valida (ok)');
  // corsa della task (runOne): nessun cambiamento durante la corsa
  const a0 = await fp(); const a1 = await fp();
  const env = PE.settle(vf, S.suiteKey(suites[0]), [...suites.map(S.suiteKey), `prova\n${S.suitesKey(suites)}`], a0, a1).env;
  assert.ok(env, 'corsa della task valida');
  // poi, fuori da ogni corsa, dep diventa 2 (con dep 2 il test è rosso)
  await sleep(30); dep(repo, 2);
  const c = PE.compare(env, await fp());
  assert.strictEqual(c.ok, false, `dep cambiata dopo la corsa della task ma la corsa vale ancora (volatile: ${JSON.stringify(env.volatile)})`);
});

// R4-A (estensione): prova insieme con dep riscritta da fuori durante la corsa; poi la task rifà i test (verdi, dep 1);
// poi dep diventa 2 fuori da ogni corsa; punto di arrivo → DEV: deve rifare i test (rossi), non unire.
test('R3c4-A (estensione): dopo una prova insieme «mossa», dep cambiata dopo i test della task ⇒ niente unione né DEV', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: SLOW });
  dep(E.repo, 1);
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const A = await taskWith(E, 'Altra', { 'other.txt': 'y\n' }, { stopAt: 'done' });
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = X => E.task(X.id).testState === 'fresh' && E.task(X.id).lastTest && E.task(X.id).lastTest.ok;
  await E.wait(() => green(A) && green(T), 'verdi da sole', 1600);
  const n0 = E.runs();
  let fired = false;
  const iv = setInterval(() => { if (!fired && E.runs() > n0) { fired = true; setTimeout(() => dep(E.repo, 1), 700); } }, 20);
  t.after(() => clearInterval(iv));
  await E.f.send({ type: 'action', action: 'combineTest', project: E.repo });
  await E.wait(() => fired, 'prova insieme partita', 1600);
  await sleep(4000);
  let vol = null; try { vol = JSON.parse(fs.readFileSync(path.join(await S.home(E.repo), 'tests', 'volatili.json'), 'utf8')); } catch { /* codice di prima */ }
  console.log('# volatili dopo la prova insieme', JSON.stringify(vol));
  const n1 = E.runs();
  await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id });
  await E.wait(() => E.runs() > n1 && green(T), 'test della task rifatti, verdi', 1600);
  await sleep(500);
  const n2 = E.runs();
  await sleep(30); dep(E.repo, 2); // fuori da ogni corsa: con la task, rosso
  await E.refresh();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  const bad = () => E.task(T.id).st === 'merged' || E.pubs().length > 0;
  for (let i = 0; i < 90 && !bad(); i++) { await sleep(100); await E.refresh(); }
  if (bad()) { await E.wait(() => E.pubs().length > 0, 'DEV', 200).catch(() => {}); }
  assert.ok(!bad(), `UNITA (${E.task(T.id).st}) e DEV pubblicati: ${E.pubs().length} [${E.pubs().join(' | ')}], main ${sh(E.repo, 'rev-parse', 'main') === head ? 'fermo' : 'avanzato'}, corse dopo: ${E.runs() - n2}`);
  console.log('# R3c4-A corse in più', E.runs() - n2);
});

test('R3c4-D2 (libreria): una voce confermata scade 7 giorni dopo l\'ultima volta che una corsa l\'ha cambiata, non dopo l\'ultima corsa; riconfermata, la scadenza riparte', { timeout: 60000 }, async t => {
  const { repo } = repoWith(t, { 't.js': REPRO });
  dep(repo, 1);
  const vf = path.join(tmp(t), 'volatili.json');
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  const real = Date.now; let off = 0; Date.now = () => real() + off;
  t.after(() => { Date.now = real; });
  const during = async () => { const a = await fp(); await sleep(20); dep(repo, 1); return [a, await fp()]; };
  const still = async () => { const a = await fp(); return [a, await fp()]; };
  // giorno 0: due corse di fila che riscrivono dep ⇒ confermata
  assert.strictEqual(PE.settle(vf, 'A', ['A'], ...(await during())).env, null);
  assert.ok(PE.settle(vf, 'A', ['A'], ...(await during())).env, 'confermata');
  // la suite gira ogni 5 giorni senza più toccare dep: la scadenza non riparte
  for (const day of [5, 10, 15]) { off = day * 864e5; assert.ok(PE.settle(vf, 'A', ['A'], ...(await still())).env); }
  off = 15 * 864e5 + 60000;
  let env = PE.settle(vf, 'A', ['A'], ...(await still())).env;
  assert.deepStrictEqual(env.volatile || [], [], 'al giorno 15 la voce confermata il giorno 0 è scaduta: torna controllata');
  await sleep(20); dep(repo, 2);
  assert.strictEqual(PE.compare(env, await fp()).ok, false, 'dep cambiata da fuori dopo la corsa: vista');
  // riconferma: una corsa che la cambia di nuovo (due di fila, perché scaduta) ⇒ la scadenza riparte da lì
  dep(repo, 1);
  off = 16 * 864e5; PE.settle(vf, 'A', ['A'], ...(await during())); PE.settle(vf, 'A', ['A'], ...(await during()));
  off = 20 * 864e5; assert.ok(PE.settle(vf, 'A', ['A'], ...(await during())).env, 'cambiata ancora: riconfermata, la corsa vale');
  off = 26 * 864e5; env = PE.settle(vf, 'A', ['A'], ...(await still())).env;
  assert.strictEqual((env.volatile || []).length, 1, 'giorno 26: 6 giorni dalla riconferma, ancora volatile');
  off = 28 * 864e5; env = PE.settle(vf, 'A', ['A'], ...(await still())).env;
  assert.deepStrictEqual(env.volatile || [], [], 'giorno 28: 8 giorni dalla riconferma, scaduta');
});



// ---------- revisione 3 (ciclo 5): nel giro solo le voci delle corse valide ----------
const TWO = TAP("let good; if (process.argv.includes('--due')) { const t0 = Date.now(); while (Date.now() - t0 < 2500) {} good = true; } else { good = !fs.existsSync('feature.txt') || require('dep') === 1; }");
test('R3c5-W1 (estensione): voce cambiata da fuori durante «Due» ⇒ widenGiro la toglie da «Uno»; rifatta solo «Due» ⇒ niente unione né DEV con «Uno» vecchia', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: TWO });
  dep(E.repo, 1);
  await start(E);
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testSuites: [{ name: 'Uno', command: 'node t.js' }, { name: 'Due', command: 'node t.js --due' }] });
  await E.refresh();
  const head = sh(E.repo, 'rev-parse', 'main');
  let fired = false;
  const iv = setInterval(() => { if (!fired && E.runs() >= 2) { fired = true; setTimeout(() => dep(E.repo, 2), 700); } }, 20);
  t.after(() => clearInterval(iv));
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => fired && E.runs() >= 2 && E.task(T.id).lastTest && E.task(T.id).testState === 'fresh', 'primo giro', 1600);
  await sleep(1500);
  const home = await S.home(E.repo);
  const runs = () => S.readJson(path.join(home, 'tests', `${T.id}.json`), []);
  const lastOf = n => runs().filter(x => x.suite === n && !x.targeted).slice(-1)[0];
  console.log('# giro 1: Uno env', JSON.stringify(lastOf('Uno') && lastOf('Uno').env && lastOf('Uno').env.volatile), 'Due env', JSON.stringify(lastOf('Due') && lastOf('Due').env), 'corse', E.runs());
  const n1 = E.runs();
  await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: 'Due' });
  await E.wait(() => E.runs() > n1, 'solo «Due» partita', 1600);
  await sleep(4500);
  console.log('# dopo «Due» da sola: Due env', !!(lastOf('Due') && lastOf('Due').env), 'corse', E.runs());
  const n2 = E.runs();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  const bad = () => E.task(T.id).st === 'merged' || E.pubs().length > 0;
  for (let i = 0; i < 120 && !bad(); i++) { await sleep(100); await E.refresh(); }
  if (bad()) await E.wait(() => E.pubs().length > 0, 'DEV', 200).catch(() => {});
  console.log('# W1 corse dopo il punto di arrivo', E.runs() - n2, 'ultima Uno ok', lastOf('Uno') && lastOf('Uno').ok);
  assert.ok(!bad(), `UNITA (${E.task(T.id).st}) e DEV: ${E.pubs().length}, main ${sh(E.repo, 'rev-parse', 'main') === head ? 'fermo' : 'avanzato'}; «Uno» provata con dep 1, ora dep 2 (rossa)`);
});

// ---------- revisione 3 (ciclo 5, revisore 2): test già in corso, qui o in un'altra finestra ----------
const GATE_JS = `const sab = new Int32Array(new SharedArrayBuffer(4));
if (process.env.MAAT_C5_GATE) while (fs.existsSync(process.env.MAAT_C5_GATE)) Atomics.wait(sab, 0, 0, 30);`;
const warned = (E, re) => E.f.shown.map(String).filter(s => re.test(s));

test('R3c4-R2 (estensione): ambiente cambiato dopo i test, test lanciati da te GIÀ IN CORSO (non attesi) e punto di arrivo «dev» durante la corsa: nessun avviso falso, si unisce, un DEV', { timeout: 300000 }, async t => {
  const gate = path.join(os.tmpdir(), 'c5r2-gate-' + process.pid + '-1');
  process.env.MAAT_C5_GATE = gate; t.after(() => { delete process.env.MAAT_C5_GATE; try { fs.unlinkSync(gate); } catch { /* */ } });
  const E = setup(t, { tjs: TAP(GATE_JS + "\nconst good = !fs.existsSync('feature.txt') || require('dep') === 1;") });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Funzione', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1);
  fs.writeFileSync(gate, 'x');
  const n0 = E.runs();
  const pr = E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id }).catch(() => {});
  await E.wait(() => E.runs() > n0, 'test in corso', 1600);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await sleep(2500); await E.refresh();
  const during = warned(E, /Ho già rifatto i test|non unita/);
  console.log('# R3c4-R2 avvisi durante la corsa:', JSON.stringify(during));
  assert.deepStrictEqual(E.f.posted.filter(m => m.type === 'toast' && /già in corso/.test(m.text)).map(m => m.text), [], 'nessun messaggio «già in corso» da una rivalutazione automatica');
  fs.unlinkSync(gate);
  await pr;
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo la corsa', 1600);
  await E.wait(() => E.pubs().length === 1, 'DEV');
  await E.stays(() => E.pubs().length === 1, 1500, () => 'un solo DEV');
  assert.deepStrictEqual(during, [], 'avviso falso mentre i test erano in corso (nessuna corsa rifatta)');
});

test('R3c5-R2c (estensione): ambiente cambiato dopo i test e i test della task in corso in un\'altra finestra (segnale test-<id> preso da fuori): nessuna riesecuzione, nessun tentativo consumato, nessun avviso falso; finita quella, si unisce', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Altrove', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1); // reinstallata da fuori: la corsa salvata non vale più per l'ambiente di adesso
  // l'altra finestra: un processo vivo che tiene il segnale dei test di questa task
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const bf = path.join(busy, `test-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
  const n0 = E.runs();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await sleep(2500); await E.refresh();
  const during = warned(E, /Ho già rifatto i test|non unita/);
  assert.deepStrictEqual(during, [], 'avviso falso (tentativi consumati senza corse) mentre i test giravano altrove');
  assert.deepStrictEqual(E.f.posted.filter(m => m.type === 'toast' && /già in corso/.test(m.text)).map(m => m.text), [], 'nessun messaggio «già in corso» da una rivalutazione automatica');
  assert.strictEqual(E.runs(), n0, 'nessuna corsa qui mentre i test girano altrove');
  assert.notStrictEqual(E.task(T.id).st, 'merged', 'unita con la corsa di un altro ambiente');
  // l'altra finestra finisce senza scrivere un esito (segnale tolto, processo finito): nessuna azione qui, si unisce da sola
  fs.unlinkSync(bf); other.kill();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola: ' + warned(E, /Altrove/).join(' | '), 1600);
  await E.wait(() => E.pubs().length === 1, 'DEV');
});

test('R3c5-R2b (estensione): ambiente cambiato dopo i test, test lanciati da te già in corso, ma la suite (alla tox) cambia una dipendenza a ogni corsa da questa corsa in poi: la task fatta e verde si unisce da sola', { timeout: 300000 }, async t => {
  const gate = path.join(os.tmpdir(), 'c5r2-gate-' + process.pid + '-2');
  const vol = path.join(os.tmpdir(), 'c5r2-vol-' + process.pid + '-2');
  process.env.MAAT_C5_GATE = gate; process.env.MAAT_C5_VOL = vol;
  t.after(() => { delete process.env.MAAT_C5_GATE; delete process.env.MAAT_C5_VOL; for (const f of [gate, vol]) try { fs.unlinkSync(f); } catch { /* */ } });
  const E = setup(t, { tjs: TAP("if (process.env.MAAT_C5_VOL && fs.existsSync(process.env.MAAT_C5_VOL)) fs.writeFileSync('node_modules/dep/index.js', 'module.exports = 1; // ' + Date.now() + Math.random() + '\\n');\n" + GATE_JS + "\nconst good = !fs.existsSync('feature.txt') || require('dep') === 1;") });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Gen', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  fs.writeFileSync(vol, 'x'); fs.writeFileSync(gate, 'x');
  const n0 = E.runs();
  const pr = E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id }).catch(() => {});
  await E.wait(() => E.runs() > n0, 'test in corso', 1600);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await sleep(2500); await E.refresh();
  fs.unlinkSync(gate);
  await pr;
  for (let i = 0; i < 300 && E.task(T.id).st !== 'merged'; i++) { await sleep(50); await E.refresh(); }
  console.log('# R3c5-R2b stato', E.task(T.id).st, 'corse', E.runs() - n0, 'avvisi', JSON.stringify(warned(E, /Gen/)));
  assert.strictEqual(E.task(T.id).st, 'merged', 'fatta e verde, ma non si unisce da sola: ' + warned(E, /Gen/).join(' | '));
  await E.wait(() => E.pubs().length === 1, 'DEV');
});

test('R3c5-W1b (estensione): due suite; dipendenza cambiata da fuori durante «Due» (giro 1, «Uno» l\'aveva già caricata); poi solo «Due» rifatta: «Uno» provata con la dipendenza di prima non autorizza unione né DEV', { timeout: 300000 }, async t => {
  const flag = path.join(os.tmpdir(), 'c5r2-flag-' + process.pid + '-3');
  process.env.MAAT_C5_FLAG = flag; t.after(() => { delete process.env.MAAT_C5_FLAG; try { fs.unlinkSync(flag); } catch { /* */ } });
  const E = setup(t, { tjs: TAP("const due = process.argv.includes('--due');\nif (due && fs.existsSync(process.env.MAAT_C5_FLAG || '/nonexistent')) { fs.unlinkSync(process.env.MAAT_C5_FLAG); fs.writeFileSync('node_modules/dep/index.js', 'module.exports = 2;\\n'); }\nconst good = due || !fs.existsSync('feature.txt') || require('dep') === 1;") });
  dep(E.repo, 1);
  await start(E);
  await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testSuites: [{ name: 'Uno', command: 'node t.js' }, { name: 'Due', command: 'node t.js --due' }] });
  await E.refresh();
  fs.writeFileSync(flag, 'x');
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Widen', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  await E.wait(() => !fs.existsSync(flag) && E.runs() >= 2 && E.task(T.id).lastTest, 'giro 1 finito', 1600);
  await sleep(1500); await E.refresh();
  const runsF = JSON.parse(fs.readFileSync(path.join(await S.home(E.repo), 'tests', `${T.id}.json`), 'utf8'));
  console.log('# R3c5-W1b giro 1:', JSON.stringify(runsF.map(r => ({ s: r.suite, ok: r.ok, env: r.env ? (r.env.volatile || []).length : null }))));
  await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: 'Due' });
  await E.refresh();
  console.log('# R3c5-W1b dep ora:', fs.readFileSync(path.join(E.repo, 'node_modules', 'dep', 'index.js'), 'utf8').trim(), '· stato test', E.task(T.id).testState, E.task(T.id).lastTest && E.task(T.id).lastTest.ok);
  let uno = 0; try { execFileSync('node', ['t.js'], { cwd: T.worktree, stdio: 'ignore' }); } catch (e) { uno = e.status; }
  console.log('# R3c5-W1b «Uno» rieseguita adesso a mano: uscita', uno);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  for (let i = 0; i < 160 && !E.pubs().length; i++) { await sleep(50); await E.refresh(); }
  await sleep(1500); await E.refresh();
  const ev = (await S.readEvents(E.repo)).filter(e => e.type === 'automerge' || e.type === 'deploy').map(e => e.text);
  console.log('# R3c5-W1b esito: stato', E.task(T.id).st, '· main mosso', sh(E.repo, 'rev-parse', 'main') !== head, '· DEV', E.pubs().length, '· eventi', JSON.stringify(ev));
  assert.ok(E.task(T.id).st !== 'merged' && !E.pubs().length && sh(E.repo, 'rev-parse', 'main') === head, `unita/pubblicata con «Uno» provata su dep 1, dep ora 2 (Uno adesso esce ${uno}); DEV ${E.pubs().length}`);
});

// ---------- revisione 3 (ciclo 6): i test rifatti che non partono per un altro motivo si ritentano ----------
test('R3c6-H3 (estensione): ambiente cambiato dopo i test; i test rifatti non partono perché un\'altra finestra sta unendo o togliendo la task (segnale task-<id>): si ritenta più tardi, mai fermi in silenzio; liberata, si unisce', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Contesa', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1); // reinstallata da fuori: la corsa salvata non vale più
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const bf = path.join(busy, `task-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
  const n0 = E.runs();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await sleep(2000); await E.refresh();
  assert.strictEqual(E.runs(), n0, 'test partiti mentre la task era occupata altrove');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
  fs.unlinkSync(bf); other.kill();
  // nessuna azione tua: il ritentativo rifà i test e unisce
  await E.wait(() => E.task(T.id).st === 'merged', 'ferma in silenzio dopo che il segnale si è liberato: ' + E.f.shown.map(String).join(' | '), 400);
  await E.wait(() => E.pubs().length === 1, 'DEV');
});

// ---------- revisione 3 (ciclo 6, revisore 2): la corsa dell'altra finestra finisce senza esito ----------
for (const how of ['morta', 'rilasciata']) test(`R3c6-1-${how} (estensione): ambiente cambiato dopo i test, test della task in corso in un'altra finestra; quella finestra ${how === 'morta' ? 'muore (processo finito, segnale abbandonato)' : 'toglie il segnale senza scrivere un esito'}: la task fatta e verde riparte da sola (test rifatti, unione)`, { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Persa', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1);
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const bf = path.join(busy, `test-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
  const n0 = E.runs();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  for (let i = 0; i < 25; i++) { await sleep(100); await E.refresh(); }
  console.log('# R3c6 durante: stato', E.task(T.id).st, 'corse', E.runs() - n0);
  // l'altra finestra finisce senza esito
  other.kill(); await sleep(200);
  if (how === 'rilasciata') fs.unlinkSync(bf);
  const shownAt = E.f.shown.length;
  let st = null;
  for (let i = 0; i < 200; i++) { await sleep(100); await E.refresh(); st = E.task(T.id).st; if (st === 'merged') break; }
  const later = E.f.shown.slice(shownAt).map(String);
  console.log('# R3c6 dopo:', how, 'stato', st, 'corse qui', E.runs() - n0, 'avvisi', JSON.stringify(later), 'DEV', E.pubs().length);
  assert.strictEqual(st, 'merged', `fatta, verde, unione automatica accesa, nessuno ha più i test in corso: per 20 s nessuna unione (corse qui ${E.runs() - n0}, avvisi ${JSON.stringify(later)})`);
});

// la stessa con la corsa altrui che fallisce/finisce con esito (scrive una corsa): controllo che ci sia la rivalutazione
test('R3c6-2 (estensione): come C6R2-1, ma la corsa altrui finisce SCRIVENDO un esito nuovo (simulato: una corsa della sola suite, senza richiesta d\'avanzare né rivalutazione propria): la task si rivaluta dal giro e si unisce', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Scritta', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1);
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const bf = path.join(busy, `test-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  for (let i = 0; i < 25; i++) { await sleep(100); await E.refresh(); }
  fs.unlinkSync(bf); other.kill();
  const suite = ((await S.loadSettings(E.repo)).testSuites || [{ name: S.DEFAULT_SUITE }])[0].name;
  await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: suite });
  let st = null;
  for (let i = 0; i < 200; i++) { await sleep(100); await E.refresh(); st = E.task(T.id).st; if (st === 'merged') break; }
  console.log('# R3c6-2 stato', st, 'DEV', E.pubs().length);
  assert.strictEqual(st, 'merged');
});

// ---------- revisione 3 (ciclo 7): l'attesa dei test in corso non rilegge l'impronta; un rifiuto detto una volta ----------
async function busyWait(t, mode, holdMs, { every = 100, mid = null } = {}) {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'C7', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1);
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const bf = path.join(busy, `test-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  if (mode === 'altrove') fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
  let fps = 0; const orig = PE.fingerprintAll; PE.fingerprintAll = function (...a) { fps++; return orig.apply(this, a); };
  t.after(() => { PE.fingerprintAll = orig; });
  // le valutazioni complete (mergeCheck): una sola, quella che trova l'ambiente cambiato; durante l'attesa nessuna
  const A = require('../lib/actions');
  let checks = 0; const oc = A.mergeCheck; A.mergeCheck = function (...a) { checks++; return oc.apply(this, a); };
  t.after(() => { A.mergeCheck = oc; });
  const n0 = E.runs(), p0 = E.f.posted.length, s0 = E.f.shown.length;
  if (mode === 'errore') fs.chmodSync(busy, 0o555);
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  // con una richiesta a metà (mid), a giri e non a tempo, perché sotto carico un giro può durare secondi: la richiesta
  // dopo il primo messaggio d'errore e almeno 3 valutazioni; poi almeno altre 3 valutazioni della catena (massimo 60 s)
  const errsNow = () => E.f.posted.slice(p0).filter(m => m.type === 'toast' && /Non riesco a segnare/.test(m.text)).length;
  const t0 = Date.now(); let last = 0, midAt = null;
  const done = () => Date.now() - t0 >= holdMs && (!mid || (midAt !== null && checks - midAt >= 3));
  while (!done() && Date.now() - t0 < 60000) {
    await sleep(100);
    if (Date.now() - last >= every) { last = Date.now(); await E.refresh(); }
    if (mid && midAt === null && Date.now() - t0 >= holdMs / 2 && errsNow() >= 1 && checks >= 3) { await mid(E, T); midAt = checks; }
  }
  const toasts = E.f.posted.slice(p0).filter(m => m.type === 'toast').map(m => m.text);
  const fpsHold = fps, checksHold = checks; // durante l'attesa (dopo, i test rifatti e l'unione ne leggono altre)
  console.log(`# R3c7-${mode}: in ${holdMs} ms (AUTO_RETRY_MS ${process.env.MAAT_STUDIO_AUTO_RETRY_MS}, aggiornamento ogni ${every} ms) valutazioni ${checks}, impronte lette ${fps}, corse ${E.runs() - n0}, toast ${toasts.length} ${JSON.stringify([...new Set(toasts)])}, avvisi ${JSON.stringify(E.f.shown.slice(s0).map(String))}`);
  if (mode === 'errore') fs.chmodSync(busy, 0o755);
  if (mode === 'altrove') { fs.unlinkSync(bf); other.kill(); }
  await E.wait(() => E.task(T.id).st === 'merged', 'unita alla fine', 1600);
  return { fps: fpsHold, checks: checksHold, toasts };
}
// revisione 2 (ciclo 8): conta le valutazioni complete, non solo le impronte (che una valutazione può non arrivare a
// leggere): una sola, quella che trova l'ambiente cambiato; con un aggiornamento del pannello frequente e uno raro
for (const every of [100, 2000]) test(`R3c7-altrove (estensione): test della task in corso in un'altra finestra per 6 s, aggiornamento ogni ${every} ms: si aspetta guardando solo il segnale (una sola valutazione, una sola impronta, nessun messaggio); liberato, si unisce`, { timeout: 300000 }, async t => {
  const { fps, checks, toasts } = await busyWait(t, 'altrove', 6000, { every });
  assert.ok(checks <= 1, `valutazioni rifatte durante l'attesa: ${checks}`);
  assert.ok(fps <= 1, `impronte rilette durante l'attesa: ${fps}`);
  assert.deepStrictEqual(toasts.filter(x => /in corso|Non riesco|Non lancio/.test(x)), [], 'messaggi durante l\'attesa');
});
test('R3c7-errore (estensione): segnale non scrivibile per 6 s: il messaggio d\'errore una volta per serie di ritentativi; poi si unisce', { timeout: 300000, skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permessi POSIX non applicabili' : false }, async t => {
  const { toasts } = await busyWait(t, 'errore', 6000);
  assert.strictEqual(toasts.filter(x => /Non riesco a segnare/.test(x)).length, 1, 'messaggi d\'errore: ' + JSON.stringify(toasts));
});
test('R3c7-errore-clic (estensione): segnale non scrivibile; a metà «Fai i test»: il messaggio d\'errore di quel clic una volta sola, la catena di ritentativi non lo ripete', { timeout: 300000, skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permessi POSIX non applicabili' : false }, async t => {
  const { toasts } = await busyWait(t, 'errore', 6000, { mid: (E, T) => E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id }) });
  assert.strictEqual(toasts.filter(x => /Non riesco a segnare/.test(x)).length, 2, 'messaggi d\'errore: ' + JSON.stringify(toasts));
});
test('R3c7-errore-nuova (estensione): segnale non scrivibile; a metà una tua nuova richiesta (punto di arrivo) apre una nuova serie: il messaggio d\'errore ricompare una volta', { timeout: 300000, skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permessi POSIX non applicabili' : false }, async t => {
  const { toasts } = await busyWait(t, 'errore', 6000, { mid: (E, T) => E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'prod' }) });
  assert.strictEqual(toasts.filter(x => /Non riesco a segnare/.test(x)).length, 2, 'messaggi d\'errore: ' + JSON.stringify(toasts));
});

// ---------- revisione 2 (ciclo 7): una sola catena di ritentativi anche con una valutazione arrivata durante il segnale ----------
// i timer di AUTO_RETRY_MS in sospeso mentre track è acceso: una catena di ritentativi ne tiene al più uno
const pend = new Set(); let maxPend = 0, track = false;
{
  const oST = global.setTimeout, oCT = global.clearTimeout;
  global.setTimeout = function (fn, ms, ...a) {
    if (!track || ms !== Number(process.env.MAAT_STUDIO_AUTO_RETRY_MS)) return oST(fn, ms, ...a);
    const h = oST(() => { pend.delete(h); fn(...a); }, ms);
    pend.add(h); maxPend = Math.max(maxPend, pend.size); return h;
  };
  global.clearTimeout = function (h) { pend.delete(h); return oCT(h); };
}
test('R3c7-doppia (estensione): una seconda valutazione arrivata mentre si prende il segnale dei test (test in corso altrove) non apre una seconda catena di ritentativi; liberato, si unisce una volta', { timeout: 300000 }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'Doppia', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1);
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const bf = path.join(busy, `test-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
  const M = require('../lib/model');
  const calls = []; let fired = false;
  const orig = M.claimBusy;
  M.claimBusy = async function (repo, key, ...rest) {
    if (key === `test-${T.id}`) {
      calls.push(Date.now());
      if (!fired) {
        fired = true;
        // durante la presa del segnale: una tua scelta (punto di arrivo «prod») rivaluta la task
        E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'prod' }).catch(() => {});
        for (let i = 0; i < 100 && calls.length < 2; i++) await sleep(50);
        await sleep(350);
      }
    }
    return orig.call(this, repo, key, ...rest);
  };
  t.after(() => { M.claimBusy = orig; track = false; });
  maxPend = 0; pend.clear(); track = true;
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  const samples = []; const t0 = Date.now();
  while (Date.now() - t0 < 8000) { await sleep(100); samples.push(pend.size); }
  track = false;
  console.log(`# R3c7-doppia: segnale preso ${calls.length} volte, timer in sospeso al più ${maxPend}, campioni con 2+ ${samples.filter(x => x >= 2).length}/${samples.length}`);
  fs.unlinkSync(bf); other.kill();
  assert.ok(fired);
  assert.strictEqual(maxPend, 1, `l'attesa dei test in corso altrove non è partita, o ci sono due catene (timer in sospeso: ${maxPend})`);
  assert.ok(maxPend <= 1, `due catene di ritentativi insieme per la stessa task (timer in sospeso: ${maxPend})`);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita alla fine', 1600);
  await sleep(1500);
  assert.strictEqual(E.pubs().length, 1, 'DEV doppio o mancante: ' + JSON.stringify(E.pubs()));
});

// ---------- revisione 2 (ciclo 10): un rifiuto detto da un clic non zittisce quello, diverso, di una serie nata dopo ----------
// unione automatica spenta: task fatta e verde, nessuna serie. Un clic «una suite» rifiutato (how) segna envNoted;
// poi ambiente cambiato, segnale non scrivibile, unione automatica riaccesa: la serie nuova dice il suo rifiuto?
for (const how of ['runSuite-errore', 'runSuite-altrove', 'nessuna']) test(`R3c7-serie-nuova-${how} (estensione): un clic «una suite» rifiutato (${how}), poi una serie di ritentativi con il segnale non scrivibile: il suo messaggio si dice se è diverso da quello già detto`, { timeout: 300000, skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permessi' : false }, async t => {
  const E = setup(t, { tjs: FEATURE, config: { autoMerge: false } });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'C10', { 'feature.txt': 'x\n' }, { stopAt: 'dev' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const p0 = E.f.posted.length, s0 = E.f.shown.length;
  const suite = ((await S.loadSettings(E.repo)).testSuites || [{ name: S.DEFAULT_SUITE }])[0].name;
  const bf = path.join(busy, `task-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  if (how === 'runSuite-errore') { fs.chmodSync(busy, 0o555); await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: suite }); }
  if (how === 'runSuite-altrove') {
    fs.writeFileSync(bf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
    await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: suite });
    fs.unlinkSync(bf); other.kill(); fs.chmodSync(busy, 0o555);
  }
  if (how === 'nessuna') fs.chmodSync(busy, 0o555);
  const clickToasts = E.f.posted.slice(p0).filter(m => m.type === 'toast').map(m => m.text);
  await sleep(200);
  await sleep(30); dep(E.repo, 1);
  E.f.vscode._config.autoMerge = true;
  const p1 = E.f.posted.length;
  // almeno 6 s; dove il messaggio è atteso, finché arriva (sotto carico un giro può durare secondi; massimo 30 s)
  const t0 = Date.now();
  const errsNow = () => E.f.posted.slice(p1).filter(m => m.type === 'toast' && /Non riesco a segnare/.test(m.text)).length;
  while (Date.now() - t0 < 6000 || (how !== 'runSuite-errore' && !errsNow() && Date.now() - t0 < 30000)) { await sleep(100); await E.refresh(); }
  const seriesToasts = E.f.posted.slice(p1).filter(m => m.type === 'toast').map(m => m.text);
  const errs = seriesToasts.filter(x => /Non riesco a segnare/.test(x)).length;
  console.log(`# R3c7-serie-nuova-${how}: toast del clic ${JSON.stringify(clickToasts.map(x => x.slice(0, 70)))}; nella serie: errori ${errs}, toast ${JSON.stringify(seriesToasts.map(x => x.slice(0, 70)))}, avvisi ${JSON.stringify(E.f.shown.slice(s0).map(x => String(x).slice(0, 90)))}, stato ${E.task(T.id).st}`);
  fs.chmodSync(busy, 0o755);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita alla fine', 1600);
  await E.wait(() => E.pubs().length === 1, 'DEV una volta', 400);
  await sleep(1500); await E.refresh();
  console.log(`# R3c7-serie-nuova-${how}: fine: stato ${E.task(T.id).st}, DEV ${E.pubs().length}`);
  assert.strictEqual(E.pubs().length, 1);
  // lo stesso messaggio già detto dal clic non si ripete; uno diverso (o nessuno prima) sì, una volta
  if (how === 'runSuite-errore') assert.ok(errs <= 1, `messaggi d'errore nella serie: ${errs}`);
  else assert.strictEqual(errs, 1, `messaggi d'errore nella serie: ${errs} ${JSON.stringify(seriesToasts)}`);
});

// ---------- revisione 2 (ciclo 11): due cause di rifiuto che si alternano non ripetono i loro messaggi ----------
// Una serie di ritentativi di envStale in cui il rifiuto alterna due cause (A: segnale non scrivibile; B: un'altra
// finestra sta unendo o togliendo la task). Quante volte si dice lo stesso messaggio A nella stessa serie?
for (const mode of ['alterna', 'solo-A']) test(`R3c7-alterna-${mode} (estensione): rifiuti ${mode} in una serie di ritentativi: ogni messaggio al più una volta`, { timeout: 300000, skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'permessi' : false }, async t => {
  const E = setup(t, { tjs: FEATURE });
  dep(E.repo, 1);
  await start(E);
  const T = await taskWith(E, 'C11', { 'feature.txt': 'x\n' }, { stopAt: 'done' });
  const green = () => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && E.task(T.id).lastTest.ok;
  await E.wait(green, 'verde da sola', 1600);
  await sleep(30); dep(E.repo, 1);
  const busy = path.join(sh(E.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  const other = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { other.kill(); } catch { /* finito */ } });
  const tf = path.join(busy, `task-${T.id}.json`.replace(/[^\w.-]/g, '_'));
  const M = require('../lib/model');
  const oc = M.claimBusy; let calls = 0, on = true;
  M.claimBusy = async function (repo, key, ...a) {
    if (!on || key !== `test-${T.id}`) return oc.call(this, repo, key, ...a);
    calls++;
    if (mode === 'solo-A' || calls % 2 === 1) { fs.chmodSync(busy, 0o555); return oc.call(this, repo, key, ...a); }
    fs.chmodSync(busy, 0o755);
    fs.writeFileSync(tf, JSON.stringify({ pid: other.pid, at: Date.now(), what: T.title, token: 'altra' }));
    try { return await oc.call(this, repo, key, ...a); } finally { try { fs.unlinkSync(tf); } catch { /* tolto */ } fs.chmodSync(busy, 0o555); }
  };
  t.after(() => { M.claimBusy = oc; try { fs.chmodSync(busy, 0o755); } catch { /* tolta */ } });
  const p0 = E.f.posted.length, s0 = E.f.shown.length;
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  const t0 = Date.now();
  while (Date.now() - t0 < 60000 && (calls < 8 || Date.now() - t0 < 8000)) { await sleep(100); await E.refresh(); }
  on = false; fs.chmodSync(busy, 0o755);
  const toasts = E.f.posted.slice(p0).filter(m => m.type === 'toast').map(m => m.text);
  const A = toasts.filter(x => /Non riesco a segnare/.test(x)).length, B = toasts.filter(x => /Non lancio i test/.test(x)).length;
  console.log(`# R3c7-alterna-${mode}: claim ${calls}, toast A ${A}, B ${B}, sequenza ${JSON.stringify(toasts.map(x => x.slice(0, 40)))}, avvisi ${JSON.stringify(E.f.shown.slice(s0).map(x => String(x).slice(0, 90)))}`);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita alla fine', 1600);
  await E.wait(() => E.pubs().length === 1, 'DEV una volta', 400);
  await sleep(1500); await E.refresh();
  console.log(`# R3c7-alterna-${mode}: fine: stato ${E.task(T.id).st}, DEV ${E.pubs().length}`);
  assert.strictEqual(E.pubs().length, 1);
  assert.ok(A <= 1 && B <= 1, `messaggi ripetuti nella serie: A ${A}, B ${B}`);
  assert.strictEqual(A, 1, 'il messaggio d\'errore del segnale non detto');
  if (mode === 'alterna') assert.strictEqual(B, 1, 'il messaggio dell\'unione altrove non detto');
});

// ---------- revisione 3 (ciclo 15): conferma solo da una corsa cominciata dopo l'attesa; scadenza per le corse salvate ----------
{
// revisione 3, ciclo 15 (D1, prove di riferimento): due prove (di riferimento) dello stesso repository in contemporanea, una dipendenza cambiata DA FUORI una sola
// volta durante entrambe le corse. La voce «in attesa» della prima diventa «confermata» dalla seconda.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ATR = require('../lib/attribution');
const C = require('../lib/combine');
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function dep(dir, v) {
  const d = path.join(dir, 'node_modules', 'dep');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'index.js'), `module.exports = ${JSON.stringify(v)};\n`);
  if (!fs.existsSync(path.join(d, 'package.json'))) fs.writeFileSync(path.join(d, 'package.json'), '{"name":"dep","version":"1.0.0","main":"index.js"}\n');
  const lock = path.join(dir, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(lock)) fs.writeFileSync(lock, '{"name":"r","lockfileVersion":3}\n');
}
const SUITES = [{ name: 'Test', command: 'node t.js' }];
// il test carica dep all'inizio, poi lavora 3 s
const T = "const v = require('dep'); setTimeout(() => process.exit(v === 1 ? 0 : 1), 3000);\n";

test('R3c15-conc: dep cambiata da fuori una volta, durante due prove in contemporanea: nessuna delle due corse vale con dep di prima', { timeout: 180000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c15r3-')));
  const repo = path.join(root, 'r'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(repo, 't.js'), T);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'uno');
  const c1 = sh(repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'altro.txt'), 'x\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'due');
  const c2 = sh(repo, 'rev-parse', 'HEAD');
  dep(repo, 1);
  const pa = ATR.baselineAt(repo, c1, SUITES);
  const pb = ATR.baselineAt(repo, c2, SUITES);
  await sleep(1500);
  dep(repo, 2); // npm install in un terminale: una volta sola, da fuori
  const [a, b] = await Promise.all([pa, pb]);
  console.log('A', JSON.stringify({ ok: a.suites[0].ok, cached: a.cached, envMoved: !!a.envMoved, vol: a.env && a.env.volatile }));
  console.log('B', JSON.stringify({ ok: b.suites[0].ok, cached: b.cached, envMoved: !!b.envMoved, vol: b.env && b.env.volatile }));
  const real = await C.combineAndTest(repo, 'main', [], SUITES, { file: false });
  console.log('vera, con dep 2:', real.suites[0].ok);
  // una prova la cui corsa ha visto dep cambiare da fuori non deve valere come verde con dep 2
  const a2 = await ATR.baselineAt(repo, c1, SUITES);
  const b2 = await ATR.baselineAt(repo, c2, SUITES);
  console.log('dopo: A', a2.cached, a2.suites[0].ok, '· B', b2.cached, b2.suites[0].ok);
  // poi dep cambia ancora da fuori (3), fuori da ogni corsa: le prove salvate devono rifarsi
  dep(repo, 3);
  const a3 = await ATR.baselineAt(repo, c1, SUITES);
  const b3 = await ATR.baselineAt(repo, c2, SUITES);
  console.log('dep 3 fuori dalle corse: A', a3.cached, a3.suites[0].ok, '· B', b3.cached, b3.suites[0].ok);
  fs.rmSync(root, { recursive: true, force: true });
  assert.ok(!(b2.cached && b2.suites[0].ok) && !(a2.cached && a2.suites[0].ok), 'una prova verde con dep 1 riusata con dep 2 (la vera è rossa)');
  assert.ok(!a3.cached && !b3.cached, 'dep cambiata fuori dalle corse: la prova salvata vale ancora');
});
}
{
// revisione 3, ciclo 15 (D1, corse delle task (strumento node)): due corse della stessa suite in due task, in contemporanea; lo strumento «node» del PATH aggiornato da fuori una
// volta sola durante entrambe. La seconda corsa conferma la voce «in attesa» della prima: node diventa volatile per
// tutte le corse delle task del repository, e i cambiamenti dopo non si vedono più.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PE = require('../lib/proofenv');

test('R3c15-tools: node aggiornato una volta, da fuori, durante due corse in contemporanea', { skip: process.platform === 'win32' ? 'script di shell nel PATH' : false }, async t => {
  const P0 = process.env.PATH; t.after(() => { process.env.PATH = P0; });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c15r3t-')));
  const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
  const t1 = path.join(root, 't1'), t2 = path.join(root, 't2'), t3 = path.join(root, 't3');
  for (const d of [t1, t2, t3]) fs.mkdirSync(d);
  const node = path.join(bin, 'node');
  fs.writeFileSync(node, '#!/bin/sh\necho v20\n'); fs.chmodSync(node, 0o755);
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  const vf = path.join(root, 'volatili.json');
  const cmds = { commands: ['node t.js'] };
  const own = 'Test\nnode t.js', all = [own];
  const a0 = await PE.fingerprint(t1, cmds), b0 = await PE.fingerprint(t2, cmds);
  await new Promise(r => setTimeout(r, 30));
  fs.writeFileSync(node, '#!/bin/sh\necho v22.1.0\n'); // aggiornamento di node, una volta
  const a1 = await PE.fingerprint(t1, cmds), b1 = await PE.fingerprint(t2, cmds);
  const sa = PE.settle(vf, own, all, a0, a1), sb = PE.settle(vf, own, all, b0, b1);
  console.log('corsa T1 valida:', !!sa.env, '· corsa T2 valida:', !!sb.env, sb.env && sb.env.volatile);
  // una terza task, giorni dopo, con node di adesso; poi node cambia ancora (fuori da ogni corsa)
  const c0 = await PE.fingerprint(t3, cmds), c1 = await PE.fingerprint(t3, cmds);
  const sc = PE.settle(vf, own, all, c0, c1);
  await new Promise(r => setTimeout(r, 30));
  fs.writeFileSync(node, '#!/bin/sh\necho v23.0.0-diverso\n');
  const now3 = await PE.fingerprint(t3, cmds), now2 = await PE.fingerprint(t2, cmds);
  console.log('T3: node cambiato dopo la corsa, la corsa vale ancora:', PE.compare(sc.env, now3).ok, '· T2:', PE.compare(sb.env, now2).ok);
  fs.rmSync(root, { recursive: true, force: true });
  assert.strictEqual(sb.env, null, 'la corsa di T2 ha visto node cambiare da fuori: non deve valere');
  assert.strictEqual(PE.compare(sc.env, now3).ok, false, 'node cambiato fuori dalla corsa di T3: la corsa non deve valere');
});
}
{
// revisione 3, ciclo 15 (D2, scadenza): una voce confermata volatile il giorno 0; la corsa della task del giorno 1 (che non la cambia) la esclude.
// Giorno 10: la voce è scaduta nella memoria («then it is checked again»), dep cambia da fuori: la corsa del giorno 1
// vale ancora per l'unione e DEV (proofEnvProblem confronta solo PE.compare(r.env, adesso), senza età).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PE = require('../lib/proofenv');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function dep(dir, v) {
  const d = path.join(dir, 'node_modules', 'dep');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'index.js'), `module.exports = ${JSON.stringify(v)};\n`);
}
test('R3c15-exp: corsa salvata mentre la voce era confermata: dopo la scadenza la voce non è controllata per quella corsa', async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c15r3e-')));
  dep(repo, 1);
  const vf = path.join(repo, '..', path.basename(repo) + '-vol.json');
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  const real = Date.now; let off = 0; Date.now = () => real() + off;
  try {
    const during = async () => { const a = await fp(); await sleep(20); dep(repo, 1); return [a, await fp()]; };
    const still = async () => { const a = await fp(); return [a, await fp()]; };
    PE.settle(vf, 'A', ['A'], ...(await during()));
    assert.ok(PE.settle(vf, 'A', ['A'], ...(await during())).env, 'confermata il giorno 0');
    off = 1 * 864e5;
    const run1 = PE.settle(vf, 'A', ['A'], ...(await still())).env; // la corsa della task del giorno 1
    console.log('corsa del giorno 1, volatili:', run1.volatile);
    off = 10 * 864e5;
    const fresh = PE.settle(vf, 'A', ['A'], ...(await still())).env;
    console.log('giorno 10, una corsa nuova esclude ancora la voce?', (fresh.volatile || []).length > 0);
    await sleep(20); dep(repo, 2); // da fuori, giorno 10
    const now = await fp();
    console.log('giorno 10, dep cambiata da fuori: corsa nuova vale?', PE.compare(fresh, now).ok, '· corsa del giorno 1 vale?', PE.compare(run1, now).ok);
    assert.strictEqual(PE.compare(run1, now).ok, false, 'voce scaduta, cambiata da fuori: la corsa del giorno 1 vale ancora');
  } finally { Date.now = real; fs.rmSync(repo, { recursive: true, force: true }); try { fs.rmSync(vf); } catch { /* tolto */ } }
});
}

// revisione 3, ciclo 16: due task con la stessa suite tox (reinstalla il pacchetto del progetto a ogni corsa), fatte quasi insieme: le
// corse si sovrappongono. Ognuna lascia «in attesa» la voce; quella dell'altra, cominciata prima, non conferma.
test('R3c16-par: due task tox fatte insieme, corse sovrapposte: si uniscono da sole (un giro in più, non un avviso fermo)', { timeout: 300000 }, async t => {
  const SLOW = 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.MAAT_T_DUR || 6000));';
  const E = setup(t, { tjs: TAP(`${TOX_RESET}\n${PIP_REINSTALL}\n${SLOW}\nconst good = true;`), ignore: 'node_modules\n.tox\n' });
  await start(E);
  const A = await taskWith(E, 'ToxA', { 'a.txt': 'x\n' }, { deps: null, stopAt: 'merge', before: wt => toxWithProj(wt) });
  await sleep(Number(process.env.MAAT_T_DELAY || 3000));
  const B = await taskWith(E, 'ToxB', { 'b.txt': 'x\n' }, { deps: null, stopAt: 'merge', before: wt => toxWithProj(wt) });
  const stuck = () => E.f.shown.map(String).filter(s => /ambiente cambia ancora|non registra l'ambiente/.test(s));
  await E.wait(() => (E.task(A.id).st === 'merged' && E.task(B.id).st === 'merged') || stuck().length >= 2, 'esito', 3000);
  console.log('A', E.task(A.id).st, '· B', E.task(B.id).st, '· corse', E.runs(), '· avvisi', JSON.stringify(stuck()));
  console.log((E.out().match(/─── «Tox[AB]».*|non unita da sola.*/g) || []).join('\n'));
  assert.strictEqual(stuck().length, 0, 'avviso fermo: ' + stuck().join(' | '));
  assert.ok(E.task(A.id).st === 'merged' && E.task(B.id).st === 'merged');
});
{
// revisione 3, ciclo 16: confine della scadenza per una corsa salvata (volAt). Voce confermata il giorno 0, corsa della task il giorno 1
// (non la cambia). Giorno 7,5: la voce è scaduta (7 giorni dall'ultimo cambiamento, giorno 0), dep cambia da fuori: la
// corsa del giorno 1 non deve valere («stops counting 7 days after the last change it knew of»). Con volAt = istante
// della corsa (giorno 1) varrebbe fino al giorno 8.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PE = require('../lib/proofenv');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function dep(dir, v) {
  const d = path.join(dir, 'node_modules', 'dep');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'index.js'), `module.exports = ${JSON.stringify(v)};\n`);
}
test('R3c16-exp7: la corsa salvata scade 7 giorni dopo l\'ultimo cambiamento noto della voce, non 7 giorni dopo la corsa', async () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c16r3e-')));
  dep(repo, 1);
  const vf = path.join(repo, '..', path.basename(repo) + '-vol.json');
  const fp = () => PE.fingerprint(repo, { commands: ['node t.js'] });
  const real = Date.now; let off = 0; Date.now = () => real() + off;
  try {
    const during = async () => { const a = await fp(); await sleep(20); dep(repo, 1); return [a, await fp()]; };
    const still = async () => { const a = await fp(); return [a, await fp()]; };
    PE.settle(vf, 'A', ['A'], ...(await during()));
    assert.ok(PE.settle(vf, 'A', ['A'], ...(await during())).env, 'confermata il giorno 0');
    off = 1 * 864e5;
    const run1 = PE.settle(vf, 'A', ['A'], ...(await still())).env;
    assert.ok(run1 && run1.volatile.length === 1, 'la corsa del giorno 1 esclude la voce');
    off = 7.5 * 864e5;
    await sleep(20); dep(repo, 2);
    const now = await fp();
    assert.strictEqual(PE.compare(run1, now).ok, false, 'giorno 7,5: voce scaduta (ultimo cambiamento giorno 0), cambiata da fuori: la corsa del giorno 1 vale ancora');
  } finally { Date.now = real; fs.rmSync(repo, { recursive: true, force: true }); try { fs.rmSync(vf); } catch { /* tolto */ } }
});
}
