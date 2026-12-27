'use strict';
require('./lang-it');
// Ciclo 12 di revisione (0.19.4): obiettivo make su più righe con variabili di obiettivo, strumenti dietro env, time,
// nice, xargs e yarn run, variabile della riga di comando dentro il percorso di un include. Git vero; nessuna pubblicazione.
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
  const d = tmp('maat-r12-');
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
const time = (files, cmd) => { const d = tmp('maat-r11p-'); put(d, files); const t0 = Date.now(); dd.devRiskInfo(d, cmd); dd.detect(d); return Date.now() - t0; };


test('R12-1 «deploy-dev: ENV=dev» e poi «deploy-dev: deploy»: il prerequisito si segue e la guardia vede il suo script', async () => {
  const files = { 'Makefile': 'deploy-dev: ENV=dev\ndeploy-dev: deploy\ndeploy-prod: ENV=prod\ndeploy-prod: deploy\ndeploy:\n\t./tools/push.sh $(ENV)\n', 'tools/push.sh': '#!/bin/sh\nrsync -a dist/ staging:/srv\n' };
  const d = repo(files);
  assert.ok(dd.devRiskInfo(d, 'make deploy-dev').files.includes('tools/push.sh'));
  const e = tmp('maat-r12e-'); put(e, { ...files, 'Makefile': 'deploy-dev: export ENV=dev\ndeploy-dev: deploy\ndeploy-dev:\n\techo ok\ndeploy:\n\t./tools/push.sh $(ENV)\n' });
  assert.ok(dd.devRiskInfo(e, 'make deploy-dev').files.includes('tools/push.sh'), 'con export e la ricetta su una terza riga');
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r12h-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'push', { 'tools/push.sh': '#!/bin/sh\nrsync -a dist/ prod.example.com:/srv\n' });
  assert.deepStrictEqual((await ext._deployTouched(d, 'make deploy-dev', djPath, h)).files, ['tools/push.sh']);
});

test('R12-2 strumenti dietro env, time, nice, xargs, yarn run e bun run; «yarn run deploy:dev» resta uno script', () => {
  const d = tmp('maat-r12r-');
  for (const c of ['yarn run turbo run deploy:dev', 'bun run turbo run deploy', 'env -i turbo run deploy', 'env -u X turbo run deploy', 'time -p turbo run deploy', 'time -o t.log turbo run deploy', 'nice turbo run deploy', 'nice -n 10 turbo run deploy', 'xargs turbo run deploy']) {
    const r = dd.devRiskInfo(d, c);
    assert.ok((r.ws || []).includes('turbo'), `${c}: ${JSON.stringify(r)}`);
  }
  assert.ok(!(dd.devRiskInfo(d, 'yarn run deploy:dev').ws || []).length);
});

test('R12-3 «include config/$(ENV).mk» con make ENV=stage legge config/stage.mk e la guardia lo vede; senza ENV resta ambiguo', async () => {
  const d = repo({ 'Makefile': 'include config/$(ENV).mk\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n', 'config/stage.mk': 'HOST = 10.0.0.5\n' });
  const r = dd.devRiskInfo(d, 'make deploy-dev ENV=stage');
  assert.ok(r.files.includes('config/stage.mk') && !(r.unresolved || []).length, JSON.stringify(r));
  assert.strictEqual(dd.devRiskInfo(d, 'make deploy-dev').risk, 'ambiguous');
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r12g-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'stage', { 'config/stage.mk': 'HOST = prod.example.com\n' });
  assert.deepStrictEqual((await ext._deployTouched(d, 'make deploy-dev ENV=stage', djPath, h)).files, ['config/stage.mk']);
});

test('R12-4 tempi: «time -o» e «nice» ripetuti migliaia di volte restano rapidi', () => {
  const d = tmp('maat-r12t-');
  for (const c of ['time -o -o '.repeat(3000) + 'x', 'nice -n 1 '.repeat(3000) + 'x', 'env -u A '.repeat(3000) + 'x', 'xargs -0 '.repeat(3000) + 'x']) {
    const t0 = Date.now(); dd.devRiskInfo(d, c); const ms = Date.now() - t0;
    assert.ok(ms < 2000, `${c.slice(0, 20)}…: ${ms} ms`);
  }
});

test('R12-5 la ricetta di un obiettivo scritto su più righe è quella della riga che ne ha una', () => {
  const d = tmp('maat-r12m-');
  put(d, { 'Makefile': 'deploy-dev: ENV=dev\ndeploy-dev:\n\t./tools/push.sh $(ENV)\n', 'tools/push.sh': '#!/bin/sh\nrsync -a dist/ staging:/srv\n' });
  assert.ok(dd.devRiskInfo(d, 'make deploy-dev').files.includes('tools/push.sh'));
});

test('R12-6 opzioni di ciascun prefisso: «-s» di pnpm e yarn, «-k» e «-s» di sudo, «-iu», poetry e uv con opzioni prima di run', () => {
  const d = tmp('maat-r12o-');
  const forms = {
    'pnpm -s turbo run deploy': 'turbo', 'yarn -s turbo run deploy': 'turbo', 'pnpm -s nx run web:deploy': 'nx', 'sudo -k turbo run deploy': 'turbo', 'sudo -s turbo run deploy': 'turbo',
    'npx -s turbo run deploy': 'turbo', 'pnpm -p turbo run deploy': 'turbo', 'sudo -iu deploy turbo run deploy': 'turbo', 'poetry -C infra run invoke deploy': 'invoke',
    'poetry --directory infra run invoke deploy': 'invoke', 'uv --directory infra run invoke deploy': 'invoke', 'uv --project infra run invoke deploy': 'invoke',
    'pipenv --python 3.12 run invoke deploy': 'invoke', 'xargs -n1 turbo run deploy': 'turbo', 'xargs -I {} turbo run deploy': 'turbo',
  };
  for (const [c, n] of Object.entries(forms)) assert.ok((dd.devRiskInfo(d, c).unresolved || []).includes(n), `${c}: ${JSON.stringify(dd.devRiskInfo(d, c))}`);
});

test('R12-7 «yarn -s turbo» in uno script npm: la guardia vede gli script dei pacchetti', async () => {
  const d = repo({ 'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'], scripts: { 'deploy:dev': 'yarn -s turbo run deploy --filter=web' } }), 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel deploy' } }) });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r12y-'), 'deploy.json');
  okAt(d, djPath);
  const h = maatMerge(d, 'prod', { 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { deploy: 'vercel deploy --prod' } }) });
  assert.deepStrictEqual((await ext._deployTouched(d, 'npm run deploy:dev', djPath, h)).files, ['apps/web/package.json']);
});

test('R12-8 wildcard con più di 50 file e più di 200 riferimenti senza variabili: ambigui, non in silenzio', () => {
  const d = tmp('maat-r12w-');
  const files = { 'Makefile': 'include $(wildcard config/*.conf)\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n' };
  for (let i = 0; i < 60; i++) files[`config/c${String(i).padStart(2, '0')}.conf`] = `X${i} = 1\n`;
  put(d, files);
  assert.ok(un(d, 'make deploy-dev').includes('include $(wildcard config/*.conf): più di 50 file'));
  const e = tmp('maat-r12n-');
  put(e, { 'Makefile': 'deploy-dev: ' + Array.from({ length: 205 }, (_, i) => `p${i}`).join(' ') + '\n' + Array.from({ length: 205 }, (_, i) => `p${i}:\n\ttrue\n`).join(''), 'tools/push.sh': 'true\n' });
  assert.ok(un(e, 'make deploy-dev').includes('troppi riferimenti'));
});

test('R12-9 tempi: molti obiettivi in un Makefile lungo, «pnpm --filter» ripetuto', () => {
  const big = '\n'.repeat(60000);
  const cases = {
    obiettivi: { files: { 'Makefile': 'deploy-dev: ' + Array.from({ length: 190 }, (_, i) => `p${i}`).join(' ') + '\n' + Array.from({ length: 190 }, (_, i) => `p${i}:\n\ttrue\n`).join('') + big }, cmd: 'make deploy-dev' },
    filtri: { files: { 'Makefile': 'deploy-dev:\n\t' + 'pnpm --filter=a '.repeat(600) + '\n' }, cmd: 'make deploy-dev' },
    comando: { files: {}, cmd: 'pnpm --filter=a '.repeat(1875) },
  };
  for (const [k, c] of Object.entries(cases)) {
    const d = tmp('maat-r12q-'); put(d, c.files);
    const t0 = Date.now(); dd.devRiskInfo(d, c.cmd); dd.detect(d); const ms = Date.now() - t0;
    assert.ok(ms < 5000, `${k}: ${ms} ms`);
  }
});

test('R12-10 tetti delle chiamate: più di 20 in un passo è ambiguo; lo stesso pacchetto ripetuto conta una volta, più di 20 diversi no', () => {
  const d = tmp('maat-r12c-');
  assert.ok(un(d, 'pnpm --filter=a '.repeat(30) + 'run x').includes('troppe chiamate in un passo'));
  assert.ok(!un(d, 'pnpm ' + '--filter=a '.repeat(25) + 'run deploy:dev').includes('troppi pacchetti'));
  assert.ok(un(d, 'pnpm ' + Array.from({ length: 25 }, (_, i) => `--filter=p${i} `).join('') + 'run deploy:dev').includes('troppi pacchetti'));
});
