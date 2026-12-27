'use strict';
require('./lang-it');
// Ciclo 11 di revisione (0.19.4): tempi con make annidati e valori diversi, include visto prima in profondità, override dopo
// l'include, opzioni con valore, MAKEFLAGS=, tetto degli include sui file distinti. Git vero;
// nessuna pubblicazione.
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
  const d = tmp('maat-r11-');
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

const okAt = (d, djPath) => fs.writeFileSync(djPath, JSON.stringify({ devOk: sh(d, 'rev-parse', 'HEAD') }));
const time = (files, cmd) => { const d = tmp('maat-r11p-'); put(d, files); const t0 = Date.now(); dd.devRiskInfo(d, cmd); dd.detect(d); return Date.now() - t0; };

test('R11-1 make annidati con valori tutti diversi: il Makefile non si rilegge se nessun include usa la variabile', () => {
  const cases = {
    distinti: time({ 'Makefile': 'deploy-dev:\n' + Array.from({ length: 3000 }, (_, i) => `\t$(MAKE) pushI V=${i}\n`).join('') + 'pushI:\n\ttrue\n' }, 'make deploy-dev'),
    conAssegnazioni: time({ 'Makefile': 'X=1\n'.repeat(4000) + 'deploy-dev:\n' + Array.from({ length: 1000 }, (_, i) => `\t$(MAKE) pushI V=${i}\n`).join('') + 'pushI:\n\ttrue\n' }, 'make deploy-dev'),
    file: time({ 'Makefile': 'deploy-dev:\n' + Array.from({ length: 300 }, (_, i) => `\t$(MAKE) -f o.mk p V=${i}\n`).join(''), 'o.mk': 'Y=1\n'.repeat(15000) + 'p:\n\ttrue\n' }, 'make deploy-dev'),
    cartella: time({ 'Makefile': 'deploy-dev:\n' + Array.from({ length: 300 }, (_, i) => `\t$(MAKE) -C sub p V=${i}\n`).join(''), 'sub/Makefile': 'include $(V).mk\nY=1\n'.repeat(3000) + 'p:\n\ttrue\n' }, 'make deploy-dev'),
    includeUsato: time({ 'Makefile': 'deploy-dev:\n' + Array.from({ length: 300 }, (_, i) => `\t$(MAKE) -C sub p V=v${i}.mk\n`).join(''), 'sub/Makefile': 'include $(V)\n' + 'Y=1\n'.repeat(10000) + 'p:\n\ttrue\n' }, 'make deploy-dev'),
  };
  for (const [k, ms] of Object.entries(cases)) assert.ok(ms < 5000, `${k}: ${ms} ms`);
});

test('R11-2 un file incluso prima troppo in profondità e poi direttamente si legge, e la guardia lo vede', async () => {
  const d = repo({ 'Makefile': 'include mk/a.mk\ninclude config/hosts.conf\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'mk/a.mk': 'include mk/b.mk\n', 'mk/b.mk': 'include mk/c.mk\n', 'mk/c.mk': 'include config/hosts.conf\n', 'config/hosts.conf': 'HOST = 10.0.0.5\n' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r11h-'), 'deploy.json');
  assert.ok(dd.devRiskInfo(d, 'make deploy-dev').files.includes('config/hosts.conf'));
  okAt(d, djPath);
  const h = maatMerge(d, 'A', { 'config/hosts.conf': 'HOST = www.example.com\n' });
  assert.deepStrictEqual((await ext._deployTouched(d, 'make deploy-dev', djPath, h)).files, ['config/hosts.conf']);
});

test('R11-3 override scritto dopo l\'include non vale per quell\'include: conta il valore della riga di comando', () => {
  const d = tmp('maat-r11o-');
  put(d, { 'Makefile': 'include $(CONFIG)\noverride CONFIG := config/dev.mk\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'config/dev.mk': 'HOST = 1\n', 'config/stage.mk': 'HOST = 2\n' });
  const r = dd.devRiskInfo(d, 'make deploy-dev CONFIG=config/stage.mk');
  assert.ok(r.files.includes('config/stage.mk') && !r.files.includes('config/dev.mk'), JSON.stringify(r));
});

test('R11-4 opzioni con valore di sudo, timeout, pnpm, uv e npx: lo strumento resta riconosciuto', () => {
  const d = tmp('maat-r11r-');
  const forms = {
    'sudo --user deploy turbo run deploy': 'turbo', 'sudo -g docker turbo run deploy': 'turbo', 'timeout -k 10 600 turbo run deploy': 'turbo',
    'timeout -s KILL 600 turbo run deploy': 'turbo', 'pnpm --workspace-concurrency 1 turbo run deploy': 'turbo', 'pnpm --reporter append-only turbo run deploy': 'turbo',
    'uv run --python 3.12 invoke deploy': 'invoke', 'npx -p aws-cdk cdk deploy': 'cdk', 'npx --package aws-cdk cdk deploy': 'cdk',
  };
  for (const [c, n] of Object.entries(forms)) assert.ok((dd.devRiskInfo(d, c).unresolved || []).includes(n), `${c}: ${JSON.stringify(dd.devRiskInfo(d, c))}`);
});

test('R11-5 «MAKEFLAGS= $(MAKE)» non passa le variabili al make annidato; il tetto degli include conta i file distinti', () => {
  const d = tmp('maat-r11f-');
  put(d, {
    'Makefile': 'deploy-dev:\n\tMAKEFLAGS= $(MAKE) -C web deploy\n',
    'web/Makefile': 'CONFIG = config/prod.mk\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n', 'web/config/prod.mk': 'HOST = 1\n', 'web/config/dev.mk': 'HOST = 2\n',
  });
  const r = dd.devRiskInfo(d, 'make deploy-dev CONFIG=config/dev.mk');
  assert.ok(r.files.includes('web/config/prod.mk') && !r.files.includes('web/config/dev.mk'), JSON.stringify(r));
  const m = tmp('maat-r11i-');
  put(m, Object.fromEntries([['Makefile', Array.from({ length: 30 }, (_, i) => `include mk/m${i}.mk\n`).join('') + 'deploy-dev:\n' + Array.from({ length: 7 }, (_, i) => `\t$(MAKE) step${i} STEP=${i}\n`).join('') + Array.from({ length: 7 }, (_, i) => `step${i}:\n\trsync -a dist/ staging:/srv\n`).join('')], ...Array.from({ length: 30 }, (_, i) => [`mk/m${i}.mk`, `V${i} = 1\n`])]));
  const q = dd.devRiskInfo(m, 'make deploy-dev');
  assert.ok(q.risk === null && !(q.unresolved || []).some(x => /include/.test(x)), JSON.stringify(q));
});

const R10M = {
  'Makefile': 'deploy-dev:\n\t$(MAKE) -C infra deploy\n',
  'infra/Makefile': 'CONFIG = config/prod.mk\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n',
  'infra/config/dev.mk': 'HOST = 10.0.0.5\n', 'infra/config/prod.mk': 'HOST = 203.0.113.10\n',
};

test('R11-6 la stessa chiamata di make, prima senza e poi con variabili: la seconda si segue e legge il suo file', () => {
  const d = tmp('maat-r11a-'); put(d, R10M);
  const r = dd.devRiskInfo(d, 'make deploy-dev && make deploy-dev CONFIG=config/dev.mk');
  assert.ok(r.files.includes('infra/config/dev.mk') && r.files.includes('infra/config/prod.mk'), JSON.stringify(r));
});

test('R11-7 le variabili di una chiamata non restano alla chiamata dopo (make -C diretto)', () => {
  const d = tmp('maat-r11e-'); put(d, R10M);
  const r = dd.devRiskInfo(d, 'make deploy-dev CONFIG=config/dev.mk && make -C infra deploy');
  assert.ok(r.files.includes('infra/config/dev.mk') && r.files.includes('infra/config/prod.mk'), JSON.stringify(r));
});

test('R11-8 più di 200 file inclusi distinti: il comando diventa ambiguo, non si ferma in silenzio', () => {
  const d = tmp('maat-r11i-');
  const files = { 'Makefile': Array.from({ length: 230 }, (_, i) => `include mk/f${i}.mk\n`).join('') + 'deploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n' };
  for (let i = 0; i < 230; i++) files[`mk/f${i}.mk`] = `X${i} = 1\n`;
  put(d, files);
  const r = dd.devRiskInfo(d, 'make deploy-dev');
  assert.ok((r.unresolved || []).includes('include: più di 200 file'), JSON.stringify(r));
});

test('R11-9 con turbo, packageManager di un pacchetto cambiato ferma DEV; un pacchetto nuovo con solo name e packageManager no', async () => {
  const d = repo({ 'apps/web/package.json': JSON.stringify({ name: 'web', packageManager: 'pnpm@9.0.0', scripts: { deploy: 'vercel deploy' } }) });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r11g-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'pm', { 'apps/web/package.json': JSON.stringify({ name: 'web', packageManager: 'pnpm@9.1.0', scripts: { deploy: 'vercel deploy' } }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, ['apps/web/package.json']);
  okAt(d, djPath);
  const h2 = maatMerge(d, 'nuovo', { 'packages/lib/package.json': JSON.stringify({ name: 'lib', packageManager: 'pnpm@9.1.0' }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h2)).files, []);
});

test('R11-10 «pnpm exec cross-env turbo» e «npm -w web exec turbo»: lo strumento è riconosciuto; «pnpm -w turbo» resta', () => {
  const d = tmp('maat-r11w-');
  for (const c of ['pnpm exec cross-env NODE_ENV=dev turbo run deploy', 'yarn exec cross-env turbo run deploy', 'npm -w web exec turbo run deploy', 'npm --yes -w web exec -- turbo run deploy', 'pnpm -w turbo run deploy']) {
    const r = dd.devRiskInfo(d, c);
    assert.ok((r.ws || []).includes('turbo'), `${c}: ${JSON.stringify(r)}`);
  }
});

const un = (d, c) => dd.devRiskInfo(d, c).unresolved || [];

test('R11-11 una ventina di make annidati con variabili che nessun include usa: nessuna falsa ambiguità', () => {
  const d = tmp('maat-r11u-');
  put(d, { 'Makefile': 'deploy-dev:\n' + Array.from({ length: 24 }, (_, i) => `\t$(MAKE) push V=${i}\n`).join('') + 'push:\n\trsync -a dist/ staging:/srv\n' });
  const u = un(d, 'make deploy-dev');
  assert.ok(!u.some(x => /^make: troppe varianti|^make: troppi riferimenti/.test(x)), JSON.stringify(u));
});

test('R11-12 più di 20 valori diversi per un include con variabile: il comando diventa ambiguo, non usa il primo file letto', () => {
  const d = tmp('maat-r11v-');
  const files = { 'Makefile': 'deploy-dev:\n' + Array.from({ length: 25 }, (_, i) => `\t$(MAKE) -C sub p CFG=c${i}.mk\n`).join(''), 'sub/Makefile': 'include $(CFG)\np:\n\trsync -a dist/ web@$(HOST):/srv\n' };
  for (let i = 0; i < 25; i++) files[`sub/c${i}.mk`] = `HOST = h${i}\n`;
  put(d, files);
  assert.ok(un(d, 'make deploy-dev').includes('make: troppe varianti delle variabili'));
});

test('R11-13 il Makefile riletto per variabili diverse non conta di nuovo i suoi include nel tetto dei 200 file', () => {
  const d = tmp('maat-r11c-');
  const files = { 'Makefile': 'deploy-dev:\n' + Array.from({ length: 8 }, (_, i) => `\t$(MAKE) step CFG=c${i}.mk\n`).join('') + 'include $(CFG)\n' + Array.from({ length: 30 }, (_, i) => `include mk/f${i}.mk\n`).join('') + 'step:\n\ttrue\n' };
  for (let i = 0; i < 30; i++) files[`mk/f${i}.mk`] = `X${i} = 1\n`;
  for (let i = 0; i < 8; i++) files[`c${i}.mk`] = `Y = ${i}\n`;
  put(d, files);
  assert.ok(!un(d, 'make deploy-dev CFG=c0.mk').includes('include: più di 200 file'));
});

test('R11-14 «env -u MAKEFLAGS» e «MAKEFLAGS=-j2» azzerano le variabili; «MAKEOVERRIDES=», «MAKEFLAGS="$(MAKEFLAGS) …"» e un\'altra variabile no', () => {
  const web = { 'web/Makefile': 'CONFIG = config/prod.mk\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n', 'web/config/prod.mk': 'HOST = 1\n', 'web/config/dev.mk': 'HOST = 2\n' };
  // revisione del ciclo 12: «MAKEOVERRIDES=» nella shell non azzera (make vero passa la variabile), «MAKEFLAGS=-j2» sì
  for (const [pre, reset] of [['env -u MAKEFLAGS $(MAKE)', true], ['MAKEFLAGS=-j2 $(MAKE)', true], ['MAKEOVERRIDES= $(MAKE)', false], ['MAKEFLAGS="$(MAKEFLAGS) -j2" $(MAKE)', false], ['FOO=1 $(MAKE)', false]]) {
    const d = tmp('maat-r11z-');
    put(d, { ...web, 'Makefile': `deploy-dev:\n\t${pre} -C web deploy\n` });
    const r = dd.devRiskInfo(d, 'make deploy-dev CONFIG=config/dev.mk');
    assert.strictEqual(r.files.includes('web/config/prod.mk'), reset, `${pre}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.files.includes('web/config/dev.mk'), !reset, `${pre}: ${JSON.stringify(r)}`);
  }
});

test('R11-15 oltre 200 riferimenti con variabili in gioco: ambiguo, non saltato in silenzio', () => {
  const d = tmp('maat-r11s-');
  put(d, { 'Makefile': 'deploy-dev:\n' + Array.from({ length: 260 }, (_, i) => `\t$(MAKE) p V=${i}\n`).join('') + 'p:\n\ttrue\n' });
  assert.ok(un(d, 'make deploy-dev').includes('make: troppi riferimenti con variabili'));
});

test('R11-16 wildcard troppo in profondità: ambiguo; lo stesso file incluso poi direttamente si legge', () => {
  const d = tmp('maat-r11x-');
  put(d, { 'Makefile': 'include mk/a.mk\ninclude conf/h.mk\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'mk/a.mk': 'include mk/b.mk\n', 'mk/b.mk': 'include mk/c.mk\n', 'mk/c.mk': 'include $(wildcard conf/*.mk)\n', 'conf/h.mk': 'HOST = 1\n' });
  const r = dd.devRiskInfo(d, 'make deploy-dev');
  assert.ok((r.unresolved || []).includes('include conf/h.mk') && r.files.includes('conf/h.mk'), JSON.stringify(r));
});

test('R11-17 con turbo un package.json fuori dalle cartelle dei workspace conta anche lui', async () => {
  const d = repo({ 'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }), 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel deploy' } }), 'tools/x/package.json': JSON.stringify({ name: 'x', scripts: { go: 'true' } }) });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r11k-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'tools', { 'tools/x/package.json': JSON.stringify({ name: 'x', scripts: { go: 'vercel deploy --prod' } }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, ['tools/x/package.json']);
});
