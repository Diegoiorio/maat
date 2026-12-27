'use strict';
require('./lang-it');
// Ciclo 10 di revisione (0.19.4): pacchetti veri sotto tests/ e src/, variabili di make passate ai make annidati, opzioni
// con valore prima dello strumento, npx -y cross-env, yarn workspace, override, main e bin, make -f riletto. Git vero;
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
  const d = tmp('maat-r10-');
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
const pkg = (name, o = {}) => JSON.stringify({ name, scripts: { build: 'tsc' }, ...o }, null, 2);

test('R10-1 con turbo: un pacchetto vero sotto tests/ o src/ conta, una fixture no; main e bin contano; la guardia vede anche un pacchetto diverso da quello filtrato', async () => {
  const d = repo({ 'tests/e2e/package.json': pkg('e2e'), 'src/tools/package.json': pkg('tools'), 'packages/cli/test/fixtures/basic/package.json': pkg('f'), 'packages/ui/package.json': pkg('ui'), 'apps/web/package.json': pkg('web') });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r10h-'), 'deploy.json');
  okAt(d, djPath);
  const dep = { build: 'tsc', 'deploy:dev': 'curl -X POST https://prod.example.com/hook' };
  let h = maatMerge(d, 'A', { 'tests/e2e/package.json': pkg('e2e', { scripts: dep }), 'src/tools/package.json': pkg('tools', { scripts: dep }), 'packages/cli/test/fixtures/basic/package.json': pkg('f', { scripts: dep }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy:dev', djPath, h)).files.sort(), ['src/tools/package.json', 'tests/e2e/package.json']);
  okAt(d, djPath);
  h = maatMerge(d, 'B', { 'packages/ui/package.json': pkg('ui', { main: 'dist/index.cjs' }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, ['packages/ui/package.json'], 'main');
  okAt(d, djPath);
  h = maatMerge(d, 'C', { 'packages/ui/package.json': pkg('ui', { main: 'dist/index.cjs', bin: { ui: 'bin/ui.js' } }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, ['packages/ui/package.json'], 'bin');
  // pnpm --filter web: packages/ui conta solo perché turbo esegue gli script dei pacchetti
  okAt(d, djPath);
  h = maatMerge(d, 'D', { 'packages/ui/package.json': pkg('ui', { main: 'dist/index.cjs', bin: { ui: 'bin/ui.js' }, scripts: { build: 'tsc', deploy: 'vercel deploy --prod' } }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'pnpm --filter web exec turbo run deploy', djPath, h)).files, ['packages/ui/package.json']);
});

test('R10-2 una variabile data a make sulla riga di comando passa ai make annidati (MAKEFLAGS) e non resta alle chiamate dopo', () => {
  const d = tmp('maat-r10m-');
  put(d, {
    'Makefile': 'deploy-dev:\n\t$(MAKE) -C infra deploy\n',
    'infra/Makefile': 'CONFIG = config/prod.mk\ninclude $(CONFIG)\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n',
    'infra/config/dev.mk': 'HOST = 10.0.0.5\n', 'infra/config/prod.mk': 'HOST = 203.0.113.10\n',
  });
  const r = dd.devRiskInfo(d, 'make deploy-dev CONFIG=config/dev.mk');
  assert.ok(r.files.includes('infra/config/dev.mk') && !r.files.includes('infra/config/prod.mk'), JSON.stringify(r));
  const plain = dd.devRiskInfo(d, 'make deploy-dev');
  assert.ok(plain.files.includes('infra/config/prod.mk'), JSON.stringify(plain));
});

test('R10-3 opzioni con valore: il nome di un pacchetto non è lo strumento; npx -y cross-env e yarn workspace sì', () => {
  const d = tmp('maat-r10r-');
  // pacchetti veri, così --filter li trova (un pacchetto che non c'è è segnato per un altro motivo)
  put(d, {
    'package.json': JSON.stringify({ private: true, workspaces: ['infra/*', 'packages/*'] }),
    'infra/cdk/package.json': JSON.stringify({ name: 'cdk', scripts: { 'deploy:dev': 'rsync -a dist/ staging:/srv' } }),
    'packages/task/package.json': JSON.stringify({ name: 'task', scripts: { 'deploy:dev': 'rsync -a dist/ staging:/srv' } }),
    'deploy_dev.py': 'print(1)\n',
  });
  for (const c of ['pnpm --filter cdk run deploy:dev', 'pnpm -F cdk run deploy:dev', 'pnpm --filter task run deploy:dev', 'uv run --with invoke python deploy_dev.py']) {
    const r = dd.devRiskInfo(d, c);
    assert.ok(!(r.unresolved || []).some(x => /^(?:cdk|task|invoke)$/.test(x)), `${c}: ${JSON.stringify(r)}`);
  }
  for (const c of ['npx -y cross-env A=1 turbo run deploy', 'npx --yes cross-env NODE_ENV=dev turbo run deploy', 'yarn workspace web exec turbo run deploy', 'pnpm --filter=web exec turbo run deploy', 'pnpm --filter web exec turbo run deploy', 'pnpm -w turbo run deploy']) {
    const r = dd.devRiskInfo(d, c);
    assert.ok((r.ws || []).includes('turbo'), `${c}: ${JSON.stringify(r)}`);
  }
});

test('R10-4 override con una sola assegnazione vale su quella della riga di comando; make -f già letto si rilegge con la variabile', () => {
  const d = tmp('maat-r10o-');
  put(d, {
    'Makefile': 'override CONFIG := config/dev.mk\ninclude $(CONFIG)\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n',
    'deploy.mk': 'CONFIG = config/dev.mk\ninclude $(CONFIG)\ndeploy-dev:\n\trsync -a dist/ x:/srv\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n',
    'config/dev.mk': 'HOST = 1\n', 'config/stage.mk': 'HOST = 2\n',
  });
  const o = dd.devRiskInfo(d, 'make deploy-dev CONFIG=config/stage.mk');
  assert.ok(o.files.includes('config/dev.mk') && !o.files.includes('config/stage.mk') && o.risk === null, JSON.stringify(o));
  const f = dd.devRiskInfo(d, 'make -f deploy.mk deploy-dev && make -f deploy.mk deploy CONFIG=config/stage.mk');
  assert.ok(f.files.includes('config/stage.mk'), JSON.stringify(f));
});

test('R10-5 input costruiti per rallentare: sudo ripetuti, make annidati con variabili, include ripetuti e a cascata', () => {
  const time = (files, cmd) => { const d = tmp('maat-r10p-'); put(d, files); const t0 = Date.now(); dd.devRiskInfo(d, cmd); dd.detect(d); return Date.now() - t0; };
  const cases = {
    sudo: time({ 'Makefile': 'deploy-dev:\n\t' + 'sudo -E '.repeat(40) + '@\n' }, 'make deploy-dev'),
    sudoThen: time({ 'Makefile': 'deploy-dev:\n\t' + 'sudo -x then '.repeat(40) + '@\n' }, 'make deploy-dev'),
    sudoU: time({ 'Makefile': 'deploy-dev:\n\t' + 'sudo -u then '.repeat(40) + '@\n' }, 'make deploy-dev'),
    nested: time({ 'Makefile': 'X=1\n'.repeat(5000) + 'deploy-dev:\n' + '\t$(MAKE) pushI V=1\n'.repeat(1500) + 'pushI:\n\ttrue\n' }, 'make deploy-dev'),
    repeated: time({ 'Makefile': 'deploy-dev:\n\ttrue\n' + 'include a.mk\n'.repeat(3000), 'a.mk': 'A = 1\n'.repeat(700) }, 'make deploy-dev'),
    wildcard: time(Object.fromEntries([['Makefile', 'include $(wildcard mk/*.mk)\ndeploy-dev:\n\ttrue\n'], ...Array.from({ length: 50 }, (_, i) => [`mk/m${i}.mk`, 'include $(wildcard mk/*.mk)\nV' + i + ' = 1\n'])]), 'make deploy-dev'),
  };
  for (const [k, ms] of Object.entries(cases)) assert.ok(ms < 3000, `${k}: ${ms} ms`);
});

test('R10-6 con turbo un pacchetto rinominato (bersaglio di --filter) ferma DEV; una chiamata di make senza variabili non riusa il Makefile letto con', async () => {
  const d = repo({ 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel deploy' } }), 'apps/web2/package.json': JSON.stringify({ name: 'web-prod', scripts: { deploy: 'vercel deploy --prod' } }) });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r10h-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'ren', { 'apps/web/package.json': JSON.stringify({ name: 'web-old', scripts: { deploy: 'vercel deploy' } }), 'apps/web2/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel deploy --prod' } }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy --filter=web', djPath, h)).files.sort(), ['apps/web/package.json', 'apps/web2/package.json']);
  const m = tmp('maat-r10k-');
  put(m, { 'Makefile': 'CONFIG := config/dev.mk\ninclude $(CONFIG)\nmigrate:\n\ttrue\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n', 'config/dev.mk': 'HOST = 1\n', 'config/db.mk': 'HOST = 2\n' });
  const r = dd.devRiskInfo(m, 'make migrate CONFIG=config/db.mk && make deploy');
  assert.ok(r.files.includes('config/dev.mk') && r.files.includes('config/db.mk'), JSON.stringify(r));
});
