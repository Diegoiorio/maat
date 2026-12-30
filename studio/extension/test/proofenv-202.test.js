'use strict';
require('./lang-it');
// 0.20.2 — l'impronta dell'ambiente (lib/proofenv.js) con collegamenti che il sistema non sa seguire. Su Windows una
// .venv creata da WSL ha collegamenti di Linux (bin/python3 -> /usr/bin/python3, lib64 -> lib) che danno EACCES a stat:
// prima l'impronta era «non verificabile», ogni corsa di test salvava env null e l'unione automatica rifaceva i test due
// volte e poi si fermava con «tocca a te». Qui lo stesso errore si ottiene con un collegamento ad anello (ELOOP a stat).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PE = require('../lib/proofenv');

const CMD = ['cd modules/api && bash run_tests.sh'];
function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-pe202-')));
  t.after(() => { try { fs.chmodSync(path.join(root, 'modules', 'api', '.venv', 'lib', 'python3.12', 'site-packages', 'chiuso'), 0o755); } catch { /* non c'è */ } fs.rmSync(root, { recursive: true, force: true }); });
  const v = path.join(root, 'modules', 'api', '.venv');
  const sp = path.join(v, 'lib', 'python3.12', 'site-packages');
  fs.mkdirSync(path.join(sp, 'fastapi'), { recursive: true });
  fs.mkdirSync(path.join(v, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(v, 'pyvenv.cfg'), 'home = /usr/bin\n');
  fs.writeFileSync(path.join(sp, 'fastapi', '__init__.py'), 'x = 1\n');
  // collegamenti che stat non sa seguire (anelli): come quelli di Linux visti da Windows
  fs.symlinkSync('python3', path.join(v, 'bin', 'python3'));
  fs.symlinkSync('python3', path.join(v, 'bin', 'python'));
  fs.symlinkSync('lib64', path.join(v, 'lib64'));
  return { root, v, sp };
}

test('V202-1 collegamenti non seguibili nella .venv (ambiente creato in WSL, letto da Windows): impronta leggibile, non «non verificabile»', async t => {
  const { root } = project(t);
  assert.throws(() => fs.statSync(path.join(root, 'modules', 'api', '.venv', 'bin', 'python3')), 'stat fallisce davvero');
  const r = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(r.ok, true, `impronta: ${r.why || ''}`);
  assert.ok(r.parts['modules/api/.venv'] && r.parts['modules/api/.venv'] !== 'absent', 'la .venv del progetto è nell\'impronta');
  // lib64 rifatto verso un'altra cartella (anche lei non seguibile): l'impronta cambia
  const v = path.join(root, 'modules', 'api', '.venv');
  fs.unlinkSync(path.join(v, 'lib64')); fs.symlinkSync('lib65', path.join(v, 'lib64')); fs.symlinkSync('lib65', path.join(v, 'lib65'));
  const c = PE.compare(r, await PE.fingerprint(root, { commands: CMD }));
  assert.strictEqual(c.ok, false); assert.ok(c.changed.includes('modules/api/.venv'), JSON.stringify(c));
});

test('V202-2 due letture senza cambiamenti coincidono (l\'esito dei test resta valido per l\'unione)', async t => {
  const { root } = project(t);
  const a = await PE.fingerprint(root, { commands: CMD });
  const b = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(PE.compare(a, b).ok, true);
});

test('V202-3 il collegamento rifatto verso un altro bersaglio cambia l\'impronta; un pacchetto installato pure', async t => {
  const { root, v, sp } = project(t);
  const a = await PE.fingerprint(root, { commands: CMD });
  // nuovo bersaglio che stat non sa seguire nemmeno lui (anello): conta il bersaglio, non un collegamento rotto
  fs.symlinkSync('python3.13', path.join(v, 'bin', 'python3.13'));
  const a2 = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(PE.compare(a, a2).ok, true, 'un file in più in bin/ non conta');
  fs.unlinkSync(path.join(v, 'bin', 'python3')); fs.symlinkSync('python3.13', path.join(v, 'bin', 'python3'));
  assert.strictEqual(fs.readlinkSync(path.join(v, 'bin', 'python3')), 'python3.13');
  assert.throws(() => fs.statSync(path.join(v, 'bin', 'python3')), /ELOOP/, 'ancora non seguibile, non rotto');
  const b = await PE.fingerprint(root, { commands: CMD });
  const c1 = PE.compare(a, b);
  assert.strictEqual(c1.ok, false); assert.strictEqual(c1.reason, 'changed');
  assert.ok(c1.changed.includes('modules/api/.venv'), JSON.stringify(c1));
  fs.mkdirSync(path.join(sp, 'httpx'));
  fs.writeFileSync(path.join(sp, 'httpx', '__init__.py'), '');
  const c2 = PE.compare(b, await PE.fingerprint(root, { commands: CMD }));
  assert.strictEqual(c2.ok, false, 'pacchetto nuovo visto');
});

test('V202-4 una cartella vera che non si legge resta «non verificabile»', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, async t => {
  const { root, sp } = project(t);
  const p = path.join(sp, 'chiuso');
  fs.mkdirSync(p); fs.writeFileSync(path.join(p, 'a.py'), ''); fs.chmodSync(p, 0o000);
  const r = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.why, 'unreadable');
});

test('V202-5 una cartella di dipendenze che è essa stessa un collegamento non seguibile conta, non è «assente»', async t => {
  const { root } = project(t);
  const nm = path.join(root, 'node_modules');
  fs.symlinkSync('node_modules', nm); // anello: stat non lo segue
  const a = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(a.ok, true, `impronta: ${a.why || ''}`);
  assert.notStrictEqual(a.parts.node_modules, 'absent', 'il collegamento lascia traccia');
  fs.unlinkSync(nm); fs.symlinkSync('altrove', nm); fs.symlinkSync('altrove', path.join(root, 'altrove')); // altro bersaglio, anello
  const b = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(PE.compare(a, b).ok, false, 'rifatto verso un altro bersaglio: cambiato');
  fs.unlinkSync(nm);
  const c = await PE.fingerprint(root, { commands: CMD });
  assert.strictEqual(c.parts.node_modules, 'absent');
  assert.strictEqual(PE.compare(b, c).ok, false, 'tolto: cambiato');
});

test('V202-6 un collegamento che stat segue verso una cartella vera che non si legge (pnpm, npm link) resta «non verificabile»', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, async t => {
  const { root } = project(t);
  const real = path.join(root, 'store', 'pkg');
  fs.mkdirSync(real, { recursive: true }); fs.writeFileSync(path.join(real, 'index.js'), '');
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.symlinkSync(real, path.join(root, 'node_modules', 'pkg'));
  fs.chmodSync(real, 0o311);
  let r; try { r = await PE.fingerprint(root, { commands: CMD }); } finally { fs.chmodSync(real, 0o755); }
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.why, 'unreadable');
});
