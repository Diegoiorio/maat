'use strict';
require('./lang-it');
// Ciclo 6 di revisione (0.19.4): la guardia dopo l'unione (deployTouched) e i file da cui la pubblicazione dipende.
// Git vero; nessuna pubblicazione (deployTouched dice solo quali file cambiati contano).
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
const tmp = p => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const put = (d, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } };

function loadExt(repo) {
  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  try { delete require.cache[require.resolve('../extension.js')]; return require('../extension.js'); } finally { Module._load = orig; }
}
function repo(files) {
  const d = tmp('maat-r6-');
  sh(d, 'init', '-q', '-b', 'main'); sh(d, 'config', 'user.email', 't@example.com'); sh(d, 'config', 'user.name', 'T');
  put(d, files); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'inizio');
  return d;
}
// un'unione come quella di Maat (--no-ff, con la riga Maat-Task)
function maatMerge(d, name, files) {
  sh(d, 'checkout', '-q', '-b', name);
  put(d, files); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', name);
  sh(d, 'checkout', '-q', 'main');
  sh(d, 'merge', '--no-ff', '-q', '-m', `Maat: ${name}`, '-m', `Maat-Task: ${name}`, name);
  return sh(d, 'rev-parse', 'HEAD');
}

test('R6-1 file di pubblicazione: in cima al progetto o di un pacchetto; il codice dell\'applicazione no', () => {
  const yes = ['scripts/x.sh', 'bin/ship', 'deploy/k.yml', 'infra/main.tf', '.github/workflows/ci.yml', '.github/actions/a/action.yml', 'Dockerfile', 'Dockerfile.dev', 'docker-compose.yml', '.env', '.env.production', 'deploy-dev.sh', 'Makefile', 'common.mk', 'vercel.json', 'fly.toml', '.npmrc', 'turbo.json', 'deno.json', 'Pulumi.dev.yaml', 'packages/web/Dockerfile', 'apps/api/scripts/push.sh', 'packages/web/.env.staging', '.vercel/project.json'];
  const no = ['src/components/charts/LineChart.vue', 'src/charts/bar.ts', 'app/tools/helpers.py', 'apps/admin/src/ops/User.ts', 'src/components/DeployButton.vue', 'src/pages/deployments.tsx', 'src/deploy.test.ts', 'src/utils/deployHelpers.js', 'packages/ui/src/scripts/x.js', 'frontend/public/scripts/analytics.js', 'src/bin/index.ts', 'docs/ops/runbook.md', 'config/app.yml', 'test/fixtures/compose.yml', '.github/ISSUE_TEMPLATE/bug.md', '.github/CODEOWNERS', '.github/dependabot.yml', '.env.example', '.env.test', '.env.sample', 'tools/codegen.ts', 'README.md', 'src/a.js'];
  for (const f of yes) assert.strictEqual(dd.deploySurface(f), true, f);
  for (const f of no) assert.strictEqual(dd.deploySurface(f), false, f);
});

test('R6-2 senza una DEV riuscita: «Unisci tutte» (più unioni prima di DEV) confronta da prima di tutte, non solo l\'ultima', async () => {
  const d = repo({ 'pub-dev.js': 'require("./cfg");\n', 'cfg.js': 'module.exports = "staging"\n', 'src/a.js': '1\n' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r6h-'), 'deploy.json');
  try {
    maatMerge(d, 'A', { 'cfg.js': 'module.exports = "altro"\n' });
    const head = maatMerge(d, 'B', { 'src/a.js': '2\n' });
    const r = await ext._deployTouched(d, 'node pub-dev.js', djPath, head);
    assert.deepStrictEqual(r.files, ['cfg.js'], JSON.stringify(r));
    // una DEV fallita dopo una riuscita: si confronta dall'ultima riuscita (devOk), non da quella fallita
    // HEAD~1 sul primo genitore è l'unione A
    const mA = sh(d, 'rev-parse', 'HEAD~1');
    fs.writeFileSync(djPath, JSON.stringify({ dev: { v: 9, commit: mA, state: 'failed' }, devOk: sh(d, 'rev-list', '--max-parents=0', 'HEAD') }));
    const r2 = await ext._deployTouched(d, 'node pub-dev.js', djPath, head);
    assert.ok(r2.files.includes('cfg.js'), 'DEV fallita: dall\'ultima riuscita: ' + JSON.stringify(r2));
    // con un blocco aperto (devGuard), anche se l'ultima riuscita è più recente
    fs.writeFileSync(djPath, JSON.stringify({ dev: { v: 9, commit: mA, state: 'ok' }, devGuard: { since: sh(d, 'rev-list', '--max-parents=0', 'HEAD') } }));
    const r3 = await ext._deployTouched(d, 'node pub-dev.js', djPath, head);
    assert.ok(r3.files.includes('cfg.js'), 'blocco aperto: ' + JSON.stringify(r3));
    // l'ultima DEV riuscita è dopo A (devOk), poi una fallita su head: si confronta da devOk, quindi solo B
    fs.writeFileSync(djPath, JSON.stringify({ dev: { v: 9, commit: head, state: 'failed' }, devOk: mA }));
    assert.deepStrictEqual((await ext._deployTouched(d, 'node pub-dev.js', djPath, head)).files, [], 'da devOk');
    // senza blocco, dall'ultima DEV riuscita (dopo A): solo B, niente da fermare
    fs.writeFileSync(djPath, JSON.stringify({ dev: { v: 9, commit: mA, state: 'ok' } }));
    assert.deepStrictEqual((await ext._deployTouched(d, 'node pub-dev.js', djPath, head)).files, []);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R6-3 package.json: publishConfig, un package.json in una cartella di rilascio, .npmrc fermano DEV; le dipendenze no', async () => {
  const pj = o => JSON.stringify({ name: 'n', scripts: { 'release:dev': 'npm publish --tag dev' }, ...o }, null, 2);
  const d = repo({ 'package.json': pj({ publishConfig: { registry: 'https://staging.example.com' } }), 'deploy/package.json': '{"name":"d"}', 'src/a.js': '1\n' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r6h-'), 'deploy.json');
  try {
    const c = 'npm run release:dev';
    let h = maatMerge(d, 'dip', { 'package.json': pj({ publishConfig: { registry: 'https://staging.example.com' }, dependencies: { x: '1' }, version: '1.0.1' }) });
    assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, [], 'solo dipendenze e versione');
    // dopo ogni passo, una DEV riuscita su quel commit: il passo dopo confronta solo la sua unione
    const okAt = x => fs.writeFileSync(djPath, JSON.stringify({ dev: { v: 9, commit: x, state: 'ok' }, devOk: x }));
    okAt(h);
    h = maatMerge(d, 'reg', { 'package.json': pj({ publishConfig: { registry: 'https://registry.npmjs.org' }, dependencies: { x: '1' }, version: '1.0.1' }) });
    assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, ['package.json'], 'publishConfig');
    okAt(h);
    h = maatMerge(d, 'rc', { '.npmrc': 'registry=https://registry.npmjs.org\n' });
    assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, ['.npmrc']);
    okAt(h);
    h = maatMerge(d, 'dpj', { 'deploy/package.json': '{"name":"d","main":"x.js"}' });
    assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, ['deploy/package.json']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R6-4 include con wildcard, script senza estensione, runner che il riconoscimento non legge, from pkg import modulo', () => {
  const d = tmp('maat-r6p-');
  try {
    put(d, {
      'Makefile': 'include $(wildcard config/*.conf)\n-include $(DEPS)\ndeploy-dev:\n\trsync -a dist/ web@$(DEV_HOST):/srv\n',
      'config/hosts.conf': 'DEV_HOST = 10.0.0.5\n',
      'publish': '#!/bin/bash\nrsync -a dist/ web@staging.example.com:/srv\n',
      'ship_dev.py': 'from pkg import targets\n', 'pkg/__init__.py': '', 'pkg/targets.py': 'HOST = "staging"\n',
    });
    const a = dd.devRiskInfo(d, 'make deploy-dev');
    assert.ok(a.files.includes('config/hosts.conf'), 'il file incluso con wildcard si legge: ' + JSON.stringify(a));
    assert.strictEqual(a.risk, null, '«-include $(DEPS)» non è un falso allarme: ' + JSON.stringify(a));
    const b = dd.devRiskInfo(d, './publish dev');
    assert.ok(b.files.includes('publish'), 'script senza estensione letto: ' + JSON.stringify(b));
    fs.writeFileSync(path.join(d, 'publish'), '#!/bin/bash\nnpx vercel deploy --prod --yes\n');
    assert.strictEqual(dd.devRiskInfo(d, './publish dev').risk, 'prod');
    assert.ok(dd.devRiskInfo(d, 'python ship_dev.py').files.includes('pkg/targets.py'), 'from pkg import targets');
    for (const c of ['npx turbo run deploy:dev --filter=web', 'deno task deploy:dev', 'pulumi up -s dev']) {
      const r = dd.devRiskInfo(d, c);
      assert.strictEqual(r.risk, 'ambiguous', `${c}: codice non letto, conferma al salvataggio: ${JSON.stringify(r)}`);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R6-5 strumenti solo in posizione di comando e solo nei testi di shell; niente node_modules né binari; Kamal e Capistrano', () => {
  const d = tmp('maat-r6q-');
  try {
    put(d, {
      'package.json': JSON.stringify({ scripts: { 'deploy:dev': 'node scripts/deploy-dev.js' } }),
      'scripts/deploy-dev.js': 'const cfg = require("./cfg");\nfor (const task of steps) run(task);\n',
      'scripts/cfg.js': 'const task = "x";\nmodule.exports = { task };\n',
      'deploy_dev.py': 'for task in ["a"]:\n    pass\n',
      'deploy-dev.sh': '#!/bin/bash\nfor task in build assets; do echo $task; done\nlog just a test\nrsync -a dist/ u@staging.example.com:/srv\n',
      'node_modules/.bin/netlify': '#!/usr/bin/env node\nif (argv.prod) deploy("production")\n',
      'dist/server': 'ELF\0\0\0 production binary',
    });
    for (const c of ['npm run deploy:dev', 'python deploy_dev.py', 'bash deploy-dev.sh', './node_modules/.bin/netlify deploy', 'dist/server --migrate-dev']) {
      const r = dd.devRiskInfo(d, c);
      assert.deepStrictEqual([r.risk, r.unresolved], [null, undefined], `${c}: ${JSON.stringify(r)}`);
    }
    for (const c of ['bundle exec rake deploy:staging', 'FOO=1 npx turbo run deploy:dev', 'kamal deploy -d staging']) assert.ok((dd.devRiskInfo(d, c).unresolved || []).length, c);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  for (const f of ['Capfile', 'config/deploy.rb', 'config/deploy.staging.yml', 'config/deploy/production.rb', '.kamal/secrets']) assert.strictEqual(dd.deploySurface(f), true, f);
  for (const f of ['config/database.yml', 'config/routes.rb']) assert.strictEqual(dd.deploySurface(f), false, f);
});

test('R6-6 turbo, nx, lerna: un package.json di un pacchetto cambiato oltre le dipendenze ferma DEV (lo script che il runner esegue)', async () => {
  const web = s => JSON.stringify({ name: 'web', scripts: { 'deploy:dev': s }, dependencies: {} }, null, 2);
  const d = repo({ 'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }), 'turbo.json': '{}', 'apps/web/package.json': web('vercel deploy --yes') });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r6h-'), 'deploy.json');
  try {
    const c = 'npx turbo run deploy:dev --filter=web';
    let h = maatMerge(d, 'dip', { 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { 'deploy:dev': 'vercel deploy --yes' }, dependencies: { x: '1' } }, null, 2) });
    assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, [], 'solo una dipendenza');
    fs.writeFileSync(djPath, JSON.stringify({ dev: { v: 9, commit: h, state: 'ok' }, devOk: h }));
    h = maatMerge(d, 'prod', { 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { 'deploy:dev': 'vercel deploy --prod --yes' }, dependencies: { x: '1' } }, null, 2) });
    assert.deepStrictEqual((await ext._deployTouched(d, c, djPath, h)).files, ['apps/web/package.json']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R6-7 source di un file fisso, VAR=x ./script, exec, import Python su più righe e sottopacchetti, -include $(CONFIG) assegnata, charts/', () => {
  const d = tmp('maat-r6s-');
  try {
    put(d, {
      'deploy-dev.sh': '#!/bin/bash\nsource config/dev.env\n. ./envs/.env.dev\nrsync -a dist/ web@$HOST:/srv\n', 'config/dev.env': 'HOST=10.0.0.5\n', 'envs/.env.dev': 'X=1\n',
      'publish': '#!/bin/bash\nrsync -a dist/ web@staging:/srv\n',
      'ship_dev.py': 'from settings import (\n    HOST,\n)\nfrom pkg import targets\n', 'settings.py': 'HOST = "s"\n', 'pkg/__init__.py': '', 'pkg/targets/__init__.py': 'T = 1\n',
      'Makefile': 'CONFIG ?= config/dev.mk\n-include $(CONFIG)\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'config/dev.mk': 'HOST = 10.0.0.5\n',
    });
    const a = dd.devRiskInfo(d, 'bash deploy-dev.sh');
    assert.ok(a.files.includes('config/dev.env') && a.files.includes('envs/.env.dev'), JSON.stringify(a));
    for (const c of ['DEPLOY_ENV=dev ./publish', 'exec ./publish dev']) assert.ok(dd.devRiskInfo(d, c).files.includes('publish'), c);
    const p = dd.devRiskInfo(d, 'python ship_dev.py');
    assert.ok(p.files.includes('settings.py') && p.files.includes('pkg/targets/__init__.py'), JSON.stringify(p));
    assert.ok(dd.devRiskInfo(d, 'make deploy-dev').files.includes('config/dev.mk'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  for (const f of ['charts/app/values-dev.yaml', 'ops/deploy.yml']) assert.strictEqual(dd.deploySurface(f), true, f);
  assert.strictEqual(dd.deploySurface('src/components/charts/x.vue'), false);
});

test('R6-8 un DEV automatico fermato per un altro motivo ricorda da dove confrontare (rememberGuard): l\'unione dopo vede anche la prima', async () => {
  const d = repo({ 'pub-dev.js': 'require("./cfg");\n', 'cfg.js': '1\n', 'src/a.js': '1\n' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r6h-'), 'deploy.json');
  try {
    const hA = maatMerge(d, 'A', { 'cfg.js': '2\n' });
    await ext._rememberGuard(d, djPath, hA); // per esempio: cartella principale sporca, DEV non partito
    const since = JSON.parse(fs.readFileSync(djPath, 'utf8')).devGuard.since;
    assert.strictEqual(since, sh(d, 'rev-parse', 'HEAD~1'), 'da prima dell\'unione A');
    put(d, { 'note.txt': 'x\n' }); sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', 'commit a mano');
    const hB = maatMerge(d, 'B', { 'src/a.js': '2\n' });
    assert.deepStrictEqual((await ext._deployTouched(d, 'node pub-dev.js', djPath, hB)).files, ['cfg.js']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R6-9 chiusa per difetto: senza una base (primo commit, non unito da Maat) la guardia dice «non si sa» e DEV non parte', async () => {
  const d = repo({ 'pub-dev.js': '1\n' });
  const ext = loadExt(d);
  try {
    const r = await ext._deployTouched(d, 'node pub-dev.js', path.join(tmp('maat-r6h-'), 'deploy.json'), sh(d, 'rev-parse', 'HEAD'));
    assert.strictEqual(r.err, true, JSON.stringify(r));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
