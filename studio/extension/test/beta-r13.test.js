'use strict';
require('./lang-it');
// Ciclo 13 di revisione (0.19.4): variabili di obiettivo nel testo letto, ricette dopo «;», ultima ricetta con «:» e
// tutte con «::», tempi con migliaia di righe dello stesso obiettivo, xargs -I{} e time -f, env -i, variabili di make
// come ambiente dopo «MAKEFLAGS=», override e variabili del Makefile nel percorso di un include. Git vero; nessuna
// pubblicazione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const dd = require('../lib/deploy-detect');

const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const made = [];
const tmp = p => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const put = (d, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } };

function loadExt(repo) {
  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  try { delete require.cache[require.resolve('../extension.js')]; return require('../extension.js'); } finally { Module._load = orig; }
}
function repo(files) {
  const d = tmp('maat-r13-');
  sh(d, 'init', '-q', '-b', 'main'); sh(d, 'config', 'user.email', 't@example.com'); sh(d, 'config', 'user.name', 'T');
  put(d, files); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'inizio');
  return d;
}
function maatMerge(d, name, files) {
  sh(d, 'checkout', '-q', '-b', name);
  put(d, files); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', name);
  sh(d, 'checkout', '-q', 'main');
  sh(d, 'merge', '--no-ff', '-q', '-m', `Maat: ${name}`, '-m', `Maat-Task: ${name}`, name);
  return sh(d, 'rev-parse', 'HEAD');
}

const un = (d, c) => dd.devRiskInfo(d, c).unresolved || [];
const okAt = (d, djPath) => fs.writeFileSync(djPath, JSON.stringify({ devOk: sh(d, 'rev-parse', 'HEAD') }));
const rk = (d, c) => dd.devRiskInfo(d, c);

test('R13-1 «deploy-dev: HOST=…prod…» e poi «deploy-dev: deploy»: produzione, e l\'impronta cambia con la variabile', () => {
  const d = tmp('maat-r13v-');
  put(d, { 'Makefile': 'deploy-dev: HOST=deploy@prod.example.com\ndeploy-dev: deploy\n\ndeploy:\n\trsync -a dist/ $(HOST):/srv/app\n' });
  assert.strictEqual(rk(d, 'make deploy-dev').risk, 'prod');
  const e = tmp('maat-r13w-');
  put(e, { 'Makefile': 'deploy-dev: export HOST := dev.example.com\ndeploy-dev: deploy\n\ndeploy:\n\trsync -a dist/ $(HOST):/srv/app\n' });
  const k1 = rk(e, 'make deploy-dev').key;
  put(e, { 'Makefile': 'deploy-dev: export HOST := www.example.com\ndeploy-dev: deploy\n\ndeploy:\n\trsync -a dist/ $(HOST):/srv/app\n' });
  assert.notStrictEqual(rk(e, 'make deploy-dev').key, k1);
});

test('R13-2 ricetta dopo «;», ultima ricetta con «:», tutte con «::»', () => {
  const d = tmp('maat-r13r-');
  put(d, { 'Makefile': 'deploy-dev: ; ./ship.sh dev\n', 'ship.sh': '#!/bin/sh\nrsync -a dist/ staging:/srv\n' });
  assert.ok(rk(d, 'make deploy-dev').files.includes('ship.sh'));
  const e = tmp('maat-r13s-');
  put(e, { 'Makefile': 'deploy-dev: ; vercel deploy --prod\n' });
  assert.strictEqual(rk(e, 'make deploy-dev').risk, 'prod');
  const f = tmp('maat-r13t-');
  put(f, { 'Makefile': 'deploy-dev:\n\tvercel deploy\n\ndeploy-dev:\n\tvercel deploy --prod\n' });
  assert.strictEqual(rk(f, 'make deploy-dev').risk, 'prod', 'make esegue l\'ultima');
  const g = tmp('maat-r13u-');
  put(g, { 'Makefile': 'deploy-dev::\n\tvercel deploy --prod\n\ndeploy-dev::\n\tvercel deploy\n' });
  assert.strictEqual(rk(g, 'make deploy-dev').risk, 'prod', 'con «::» le esegue tutte');
});

test('R13-3 tempi: migliaia di righe dello stesso obiettivo, in un Makefile e nei suoi include', () => {
  const line = 'ship-dev: a\n'.repeat(5400);
  const files = { 'Makefile': Array.from({ length: 20 }, (_, i) => `include mk/f${i}.mk\n`).join('') + 'a:\n\ttrue\n' };
  for (let i = 0; i < 20; i++) files[`mk/f${i}.mk`] = line;
  const cases = { include: [files, 'make ship-dev'], detect: [{ 'Makefile': 'deploy-dev: a\n'.repeat(4600) + 'a:\n\ttrue\n' }, 'make deploy-dev'] };
  for (const [k, [fs0, c]] of Object.entries(cases)) {
    const d = tmp('maat-r13q-'); put(d, fs0);
    const t0 = Date.now(); dd.devRiskInfo(d, c); dd.detect(d); const ms = Date.now() - t0;
    assert.ok(ms < 5000, `${k}: ${ms} ms`);
  }
  const d = tmp('maat-r13o-');
  put(d, { 'Makefile': Array.from({ length: 210 }, (_, i) => `deploy-dev: p${i}\n`).join('') });
  assert.ok((rk(d, 'make deploy-dev').unresolved || []).includes('make deploy-dev: troppe righe'));
});

test('R13-4 «xargs -I{}», «time -f %e» e «/usr/bin/time»: lo strumento è riconosciuto', () => {
  const d = tmp('maat-r13x-');
  for (const c of ['echo web | xargs -I{} turbo run deploy:dev --filter={}', 'time -f %e turbo run deploy:dev', '/usr/bin/time -f %e turbo run deploy:dev', '/usr/bin/env turbo run deploy:dev']) {
    assert.ok((rk(d, c).ws || []).includes('turbo'), `${c}: ${JSON.stringify(rk(d, c))}`);
  }
});

const WEB = { 'web/Makefile': 'CONFIG ?= config/prod.mk\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n', 'web/config/prod.mk': 'HOST = 1\n', 'web/config/dev.mk': 'HOST = 2\n' };

test('R13-5 dopo «MAKEFLAGS=» la variabile arriva come ambiente (vale per «?=», non per «=»); dopo «env -i» no', () => {
  for (const [pre, mkline, dev] of [
    ['MAKEFLAGS= $(MAKE)', 'CONFIG ?= config/prod.mk', true],
    ['MAKEFLAGS= $(MAKE)', 'CONFIG = config/prod.mk', false],
    ['env -u MAKEFLAGS $(MAKE)', 'CONFIG ?= config/prod.mk', true],
    ['env -i PATH=$$PATH $(MAKE)', 'CONFIG ?= config/prod.mk', false],
    ['$(MAKE)', 'CONFIG = config/prod.mk', true],
  ]) {
    const d = tmp('maat-r13m-');
    put(d, { ...WEB, 'web/Makefile': `${mkline}\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n`, 'Makefile': `deploy-dev:\n\t${pre} -C web deploy\n` });
    const r = rk(d, 'make deploy-dev CONFIG=config/dev.mk');
    assert.strictEqual(r.files.includes('web/config/dev.mk'), dev, `${pre} / ${mkline}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.files.includes('web/config/prod.mk'), !dev, `${pre} / ${mkline}: ${JSON.stringify(r)}`);
  }
});

test('R13-6 «-include $(CONFIG)» non assegnata nel make annidato: dopo «MAKEFLAGS=» si legge il file dell\'ambiente', () => {
  const d = tmp('maat-r13n-');
  put(d, { 'Makefile': 'deploy-dev:\n\tMAKEFLAGS= $(MAKE) -C sub deploy-dev\n', 'sub/Makefile': '-include $(CONFIG)\ndeploy-dev: ship\n', 'sub/cfg/x.mk': 'ship:\n\trsync -a dist/ deploy@prod.example.com:/srv\n' });
  const r = rk(d, 'make deploy-dev CONFIG=cfg/x.mk');
  assert.ok(r.files.includes('sub/cfg/x.mk') && ['prod', 'ambiguous'].includes(r.risk), JSON.stringify(r));
});

test('R13-7 percorso di un include: override vince sulla riga di comando; una variabile assegnata nel Makefile si legge', async () => {
  const d = tmp('maat-r13p-');
  put(d, { 'Makefile': 'override ENV := prod\ninclude config/$(ENV).mk\n', 'config/stage.mk': 'deploy-dev:\n\trsync -a dist/ staging:/srv\n', 'config/prod.mk': 'deploy-dev:\n\trsync -a dist/ prod.example.com:/srv\n' });
  const r = rk(d, 'make deploy-dev ENV=stage');
  assert.ok(r.files.includes('config/prod.mk') && !r.files.includes('config/stage.mk'), JSON.stringify(r));
  const g = repo({ 'Makefile': 'ENV := dev\ninclude config/$(ENV).mk\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'config/dev.mk': 'HOST = 10.0.0.5\n' });
  assert.ok(rk(g, 'make deploy-dev').files.includes('config/dev.mk'));
  const q = tmp('maat-r13z-');
  put(q, { 'Makefile': 'ENV ?= dev\ninclude config/$(ENV).mk\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'config/dev.mk': 'HOST = 10.0.0.5\n' });
  const rq = rk(q, 'make deploy-dev');
  assert.ok(rq.files.includes('config/dev.mk') && rq.risk === 'ambiguous', JSON.stringify(rq));
  const ext = loadExt(g);
  const djPath = path.join(tmp('maat-r13h-'), 'deploy.json');
  okAt(g, djPath);
  const h = maatMerge(g, 'cfg', { 'config/dev.mk': 'HOST = prod.example.com\n' });
  assert.deepStrictEqual((await ext._deployTouched(g, 'make deploy-dev', djPath, h)).files, ['config/dev.mk']);
});

test('R13-8 opzioni con valore di env, xargs e bundle (anche prima di exec)', () => {
  const d = tmp('maat-r13e-');
  const forms = {
    'env -C infra turbo run deploy:dev': 'turbo', 'env --chdir infra turbo run deploy:dev': 'turbo', 'env -S x turbo run deploy:dev': 'turbo',
    'xargs -L 1 turbo run deploy:dev': 'turbo', 'xargs -P 4 turbo run deploy:dev': 'turbo', 'xargs -d , turbo run deploy:dev': 'turbo', 'xargs -a list.txt turbo run deploy:dev': 'turbo',
    'bundle --gemfile x exec cap deploy': 'cap', 'bundle exec --gemfile x cap deploy': 'cap',
  };
  for (const [c, n] of Object.entries(forms)) assert.ok((rk(d, c).unresolved || []).includes(n), `${c}: ${JSON.stringify(rk(d, c))}`);
});

test('R13-9 variabile nel percorso di un include con make annidati: ogni valore il suo file; oltre 20 valori ambiguo', () => {
  const d = tmp('maat-r13a-');
  put(d, { 'Makefile': 'deploy-dev:\n\t$(MAKE) -C web deploy ENV=dev\n\t$(MAKE) -C web deploy ENV=prod\n', 'web/Makefile': 'include config/$(ENV).mk\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n', 'web/config/dev.mk': 'HOST = 1\n', 'web/config/prod.mk': 'HOST = 2\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(r.files.includes('web/config/dev.mk') && r.files.includes('web/config/prod.mk'), JSON.stringify(r));
  const e = tmp('maat-r13b-');
  const files = { 'Makefile': 'deploy-dev:\n' + Array.from({ length: 25 }, (_, i) => `\t$(MAKE) -C sub p E=c${i}\n`).join(''), 'sub/Makefile': 'include cfg/$(E).mk\np:\n\ttrue\n' };
  for (let i = 0; i < 25; i++) files[`sub/cfg/c${i}.mk`] = `X = ${i}\n`;
  put(e, files);
  assert.ok((rk(e, 'make deploy-dev').unresolved || []).includes('make: troppe varianti delle variabili'));
});

test('R13-10 oltre 200 riferimenti in script npm o shell: ambiguo', () => {
  const d = tmp('maat-r13c-');
  const scripts = { 'deploy:dev': Array.from({ length: 15 }, (_, i) => `npm run a${i}`).join(' && ') };
  for (let i = 0; i < 15; i++) { scripts[`a${i}`] = Array.from({ length: 15 }, (_, j) => `npm run b${i}x${j}`).join(' && '); for (let j = 0; j < 15; j++) scripts[`b${i}x${j}`] = 'true'; }
  put(d, { 'package.json': JSON.stringify({ scripts }) });
  assert.ok((rk(d, 'npm run deploy:dev').unresolved || []).includes('troppi riferimenti'));
  const e = tmp('maat-r13d-');
  const files = { 'deploy-dev.sh': '#!/bin/sh\n' + Array.from({ length: 210 }, (_, i) => `./s/x${i}.sh\n`).join('') };
  for (let i = 0; i < 210; i++) files[`s/x${i}.sh`] = 'true\n';
  put(e, files);
  assert.ok((rk(e, './deploy-dev.sh').unresolved || []).includes('troppi riferimenti'));
});

test('R13-11 più di 20 chiamate di make in un passo: ambiguo', () => {
  const d = tmp('maat-r13k-');
  put(d, { 'Makefile': 'p:\n\ttrue\n' });
  assert.ok((rk(d, 'make p '.repeat(25).trim()).unresolved || []).includes('troppe chiamate in un passo'));
});


test('R13-12 ciclo 14: «env -i $(MAKE)», ricetta ridefinita dopo un include, «;» in una variabile di obiettivo, time -f fra virgolette', () => {
  const d = tmp('maat-r14a-');
  put(d, { 'Makefile': 'deploy-dev:\n\tenv -i $(MAKE) -C sub ship\n', 'sub/Makefile': 'ENV ?= prod\ninclude conf/$(ENV).mk\nship:\n\ttrue\n', 'sub/conf/prod.mk': 'x:\n\tvercel deploy --prod\nship: x\n', 'sub/conf/dev.mk': 'x:\n\ttrue\n' });
  const r = rk(d, 'make deploy-dev ENV=dev');
  assert.ok(r.files.includes('sub/conf/prod.mk') && !r.files.includes('sub/conf/dev.mk'), JSON.stringify(r));
  const e = tmp('maat-r14b-');
  put(e, { 'Makefile': 'include common.mk\ndeploy-dev:\n\trsync -a dist/ deploy@prod.example.com:/srv\n', 'common.mk': 'deploy-dev:\n\trsync -a dist/ deploy@dev.example.com:/srv\n' });
  assert.strictEqual(rk(e, 'make deploy-dev').risk, 'prod');
  const f = tmp('maat-r14c-');
  put(f, { 'Makefile': 'deploy-dev:\n\trsync -a dist/ deploy@prod.example.com:/srv\ndeploy-dev: PRE = cd dist; ls\n' });
  assert.strictEqual(rk(f, 'make deploy-dev').risk, 'prod');
  const g = tmp('maat-r14d-');
  assert.ok((rk(g, "time -f '%e %M' turbo run deploy").ws || []).includes('turbo'));
});

test('R13-13 ciclo 14: una variabile assegnata dopo l\'include non vale per il percorso; più di 50 variabili di obiettivo ambiguo', () => {
  const d = tmp('maat-r14e-');
  put(d, { 'Makefile': 'include conf/$(ENV).mk\nENV := dev\ndeploy-dev:\n\ttrue\n', 'conf/dev.mk': 'X = 1\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok(!r.files.includes('conf/dev.mk') && r.risk === 'ambiguous', JSON.stringify(r));
  const e = tmp('maat-r14f-');
  put(e, { 'Makefile': Array.from({ length: 52 }, (_, i) => `deploy-dev: V${i}=x\n`).join('') + 'deploy-dev:\n\ttrue\n' });
  assert.ok((rk(e, 'make deploy-dev').unresolved || []).includes('make deploy-dev: troppe righe'));
});

test('R13-14 ciclo 14: tempi con «-a)» ripetuto dietro env, time, sudo, xargs e con molti file inclusi pieni di righe-obiettivo', () => {
  const d = tmp('maat-r14t-');
  for (const p of ['env -a) ', 'time -x) ', 'sudo -a) ', 'xargs -a) ']) {
    const t0 = Date.now(); rk(d, p.repeat(40) + 'zzz'); const ms = Date.now() - t0;
    assert.ok(ms < 2000, `${p}: ${ms} ms`);
  }
  const e = tmp('maat-r14u-');
  const files = { 'Makefile': Array.from({ length: 30 }, (_, i) => `include mk/f${i}.mk\n`).join('') };
  for (let i = 0; i < 30; i++) files[`mk/f${i}.mk`] = `deploy-dev: b${i}\n`.repeat(5000);
  put(e, files);
  // revisione del ciclo 15: due analisi dello stesso Makefile nello stesso processo (senza l'indice passato a recipe() la
  // seconda costava decine di secondi)
  const t0 = Date.now(); rk(e, 'make deploy-dev'); rk(e, 'make deploy-dev'); dd.detect(e); const ms = Date.now() - t0;
  assert.ok(ms < 5000, `include: ${ms} ms`);
});
