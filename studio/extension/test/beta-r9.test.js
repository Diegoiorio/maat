'use strict';
require('./lang-it');
// Ciclo 9 di revisione (0.19.4): strumenti con opzioni e versione, include sovrascritto da un make annidato o da uno script
// npm, assegnazioni nei file inclusi, tempi con molti include, source dentro i costrutti di shell, import Python fra
// parentesi, package.json di prova e project.json di nx. Git vero; nessuna pubblicazione.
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
  const d = tmp('maat-r9-');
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

test('R9-1 strumenti con opzioni prima del nome, con la versione, dietro cross-env, timeout, node_modules/.bin e i costrutti { ( !', () => {
  const d = tmp('maat-r9r-');
  const forms = {
    'pnpm --filter web exec turbo run deploy': 'turbo', 'pnpm -w turbo run deploy': 'turbo', 'pnpm -w exec turbo run deploy': 'turbo',
    'npx turbo@2 run deploy': 'turbo', 'npx nx@latest run web:deploy': 'nx', 'npx lerna@8 run deploy': 'lerna', 'pnpm dlx turbo@1.13 run deploy': 'turbo',
    'bunx --bun turbo run deploy': 'turbo', 'sudo -E kamal deploy': 'kamal', 'bundle exec --gemfile=Gemfile kamal deploy': 'kamal',
    'uv run --env-file .env.dev invoke deploy': 'invoke', 'cross-env NODE_ENV=dev turbo run deploy': 'turbo', 'npx cross-env X=1 turbo run deploy': 'turbo',
    'timeout 30m kamal deploy': 'kamal', './node_modules/.bin/turbo run deploy': 'turbo',
    '{ turbo run deploy; }': 'turbo', '( turbo run deploy )': 'turbo', '! turbo run deploy': 'turbo',
  };
  for (const [c, n] of Object.entries(forms)) {
    const r = dd.devRiskInfo(d, c);
    assert.ok((r.unresolved || []).includes(n), `${c}: ${JSON.stringify(r)}`);
    if (/^(?:turbo|nx|lerna)$/.test(n)) assert.ok((r.ws || []).includes(n), `${c}: ws ${JSON.stringify(r)}`);
  }
  // nessun falso allarme: sudo e timeout davanti ad altro, un pacchetto con «turbo» nel nome
  for (const c of ['sudo -u deploy rsync -a dist/ staging:/srv', 'timeout 30 rsync -a dist/ staging:/srv', 'npx turbo-ignore']) {
    const r = dd.devRiskInfo(d, c);
    assert.ok(!(r.unresolved || []).some(x => /^(?:turbo|kamal)$/.test(x)), `${c}: ${JSON.stringify(r)}`);
  }
});

test('R9-2 guardia con «pnpm --filter web exec turbo» e «npx turbo@2»: lo script di un pacchetto cambiato ferma DEV', async () => {
  const web = s => JSON.stringify({ name: 'web', scripts: { deploy: s } }, null, 2);
  const d = repo({ 'apps/web/package.json': web('vercel deploy --yes'), 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r9h-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'A', { 'apps/web/package.json': web('vercel deploy --prod --yes') });
  for (const c of ['pnpm --filter web exec turbo run deploy', 'npx turbo@2 run deploy --filter=web']) assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, ['apps/web/package.json'], c);
});

test('R9-3 include $(CONFIG) sovrascritto da un make annidato o da uno script npm: si legge il file vero e la guardia lo vede', async () => {
  const mk = 'CONFIG = config/dev.mk\ninclude $(CONFIG)\ndeploy-dev:\n\t$(MAKE) deploy CONFIG=config/stage.mk\ndeploy:\n\trsync -a dist/ web@$(HOST):/srv\n';
  const d = repo({ 'Makefile': mk, 'config/dev.mk': 'HOST = 10.0.0.5\n', 'config/stage.mk': 'HOST = 10.0.0.7\n', 'package.json': JSON.stringify({ scripts: { 'deploy:dev': 'make deploy CONFIG=config/stage.mk' } }) });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r9h-'), 'deploy.json');
  for (const c of ['make deploy-dev', 'npm run deploy:dev']) assert.ok(dd.devRiskInfo(d, c).files.includes('config/stage.mk'), `${c}: ${JSON.stringify(dd.devRiskInfo(d, c))}`);
  okAt(d, djPath);
  const h = maatMerge(d, 'A', { 'config/stage.mk': 'HOST = 203.0.113.10\n' });
  for (const c of ['make deploy-dev', 'npm run deploy:dev']) assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, ['config/stage.mk'], c);
});

test('R9-4 una variabile riassegnata in un file incluso prima non vale il primo valore; molti include restano veloci', () => {
  const d = tmp('maat-r9m-');
  put(d, { 'Makefile': 'CONFIG = config/dev.mk\ninclude mk/common.mk\ninclude $(CONFIG)\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'mk/common.mk': 'CONFIG = config/stage.mk\n', 'config/dev.mk': 'HOST = 1\n', 'config/stage.mk': 'HOST = 2\n' });
  const r = dd.devRiskInfo(d, 'make deploy-dev');
  assert.ok(!r.files.includes('config/dev.mk') && r.risk === 'ambiguous', JSON.stringify(r));
  const p = tmp('maat-r9p-');
  fs.writeFileSync(path.join(p, 'Makefile'), 'deploy-dev:\n\trsync -a dist/ x:/srv\n' + 'A=x\n'.repeat(8000) + 'include $(A)\n'.repeat(2520));
  const t0 = Date.now(); dd.devRiskInfo(p, 'make deploy-dev'); dd.devRiskInfo(p, 'make -C . deploy-dev');
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `${ms} ms`);
});

test('R9-5 source dentro then, { }, ( ), builtin e command: il file conta', () => {
  const d = tmp('maat-r9s-');
  put(d, {
    'deploy-dev.sh': '#!/bin/bash\nif [ -f config/a.env ]; then source config/a.env; fi\n{ source config/b.env; }\n( . config/c.env; rsync -a dist/ x:/srv )\nbuiltin source config/d.env\ncommand . config/e.env\n',
    'config/a.env': 'A=1\n', 'config/b.env': 'B=1\n', 'config/c.env': 'C=1\n', 'config/d.env': 'D=1\n', 'config/e.env': 'E=1\n',
  });
  const f = dd.devRiskInfo(d, 'bash deploy-dev.sh').files;
  for (const x of ['a', 'b', 'c', 'd', 'e']) assert.ok(f.includes(`config/${x}.env`), `${x}: ${JSON.stringify(f)}`);
});

test('R9-6 import Python fra parentesi: i nomi dentro (anche con commenti) sono moduli letti, assoluti e relativi', () => {
  const d = tmp('maat-r9y-');
  put(d, {
    'ship_dev.py': 'from pkg import (\n    targets,  # destinazioni\n    other,\n)\n', 'pkg/__init__.py': '', 'pkg/targets.py': 'T = 1\n', 'pkg/other.py': 'O = 1\n',
    'tools/pub/run_dev.py': 'from . import (\n    util,\n)\n', 'tools/pub/util.py': 'x = 1\n',
    'open_dev.py': 'from pkg import (\n' + '    a,\n'.repeat(20000),
  });
  const a = dd.devRiskInfo(d, 'python ship_dev.py').files;
  assert.ok(a.includes('pkg/targets.py') && a.includes('pkg/other.py'), JSON.stringify(a));
  assert.ok(dd.devRiskInfo(d, 'python tools/pub/run_dev.py').files.includes('tools/pub/util.py'));
  const t0 = Date.now(); dd.devRiskInfo(d, 'python open_dev.py');
  assert.ok(Date.now() - t0 < 3000, 'parentesi non chiusa');
});

test('R9-7 con turbo/nx: package.json di prova e pacchetti nuovi senza script non contano, config sì; project.json di nx anche in libs/data', async () => {
  const d = repo({ 'packages/cli/package.json': JSON.stringify({ name: 'cli', scripts: { build: 'tsc' } }), 'packages/cli/test/fixtures/basic/package.json': '{"name":"f"}', 'libs/data/project.json': '{}', 'packages/cli/test/fixtures/x/project.json': '{}' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r9h-'), 'deploy.json');
  okAt(d, djPath);
  let h = maatMerge(d, 'fx', { 'packages/cli/test/fixtures/basic/package.json': '{"name":"f","scripts":{"deploy":"x"}}', 'packages/new/package.json': '{"name":"new"}', 'packages/cli/test/fixtures/x/project.json': '{"a":1}' });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, []);
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx nx run-many -t deploy', djPath, h)).files, []);
  okAt(d, djPath);
  h = maatMerge(d, 'cfg', { 'packages/cli/package.json': JSON.stringify({ name: 'cli', scripts: { build: 'tsc' }, config: { target: 'prod' } }), 'libs/data/project.json': '{"targets":{"deploy":{}}}' });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, ['packages/cli/package.json']);
  assert.deepStrictEqual((await ext._deployTouched(d, 'npx nx run-many -t deploy', djPath, h)).files.sort(), ['libs/data/project.json', 'packages/cli/package.json']);
});
