'use strict';
require('./lang-it');
// Ciclo 8 di revisione (0.19.4): import Python consecutivi, strumenti dietro prefissi, include con variabile sovrascritta,
// source di un .env, package.json e project.json dei pacchetti con turbo/nx. Git vero; nessuna pubblicazione.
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
  const d = tmp('maat-r8-');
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

test('R8-1 Python: due «from … import» di seguito (assoluti e relativi) si leggono tutti e due, e un\'unione che cambia il secondo ferma DEV', async () => {
  const d = repo({
    'deploy_dev.py': 'from config import base\nfrom targets import HOST\nrun(HOST)\n', 'config.py': 'base = 1\n', 'targets.py': 'HOST = "staging.example.com"\n',
    'tools/pub/ship_dev.py': 'from . import util\nfrom .targets import HOST\n', 'tools/pub/util.py': 'x = 1\n', 'tools/pub/targets.py': 'HOST = "s"\n',
    'multi_dev.py': 'from settings import (\n    HOST,  # destinazione\n    PORT,\n)\nfrom targets import HOST\n', 'settings.py': 'HOST = 1\nPORT = 2\n',
  });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r8h-'), 'deploy.json');
  try {
    assert.ok(dd.devRiskInfo(d, 'python deploy_dev.py').files.includes('targets.py'));
    assert.ok(dd.devRiskInfo(d, 'python tools/pub/ship_dev.py').files.includes('tools/pub/targets.py'));
    const m = dd.devRiskInfo(d, 'python multi_dev.py').files;
    assert.ok(m.includes('settings.py') && m.includes('targets.py'), JSON.stringify(m));
    fs.writeFileSync(djPath, JSON.stringify({ devOk: sh(d, 'rev-parse', 'HEAD') }));
    const h = maatMerge(d, 'A', { 'targets.py': 'HOST = "prod.example.com"\n' });
    assert.deepStrictEqual((await ext._deployTouched(d, 'python deploy_dev.py', djPath, h)).files, ['targets.py']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R8-2 strumenti dietro prefissi (make @ e -, pnpm/yarn, npm exec, then, exec, sudo, dotenv --, $( ), case, poetry run, bin/): confermati al salvataggio', () => {
  const d = tmp('maat-r8r-');
  try {
    put(d, {
      'Makefile': 'deploy-dev:\n\t@npx turbo run deploy --filter=web\nship-dev:\n\t-turbo run deploy\n',
      'deploy-dev.sh': '#!/bin/bash\nfor task in build assets; do echo $task; done\ntask=$1\necho "turbo run deploy"\nrsync -a dist/ u@staging.example.com:/srv\n',
    });
    for (const c of ['make deploy-dev', 'make ship-dev']) { const r = dd.devRiskInfo(d, c); assert.ok((r.unresolved || []).includes('turbo') && (r.ws || []).includes('turbo'), `${c}: ${JSON.stringify(r)}`); }
    const forms = {
      'pnpm turbo run deploy': 'turbo', 'yarn turbo run deploy': 'turbo', 'npm exec -- turbo run deploy': 'turbo', 'npm exec turbo -- run deploy': 'turbo',
      'if true; then turbo run deploy; fi': 'turbo', 'exec turbo run deploy': 'turbo', 'dotenv -e .env.dev -- turbo run deploy': 'turbo',
      'OUT=$(turbo run deploy)': 'turbo', 'case $1 in dev) turbo run deploy ;; esac': 'turbo', 'pnpm nx run web:deploy': 'nx', 'yarn nx run web:deploy': 'nx',
      'sudo kamal deploy': 'kamal', 'exec pulumi up': 'pulumi', 'poetry run invoke deploy': 'invoke', 'pipenv run fab deploy': 'fab',
      'bin/kamal deploy -d staging': 'kamal', 'bin/rake deploy:staging': 'rake', './bin/cap staging deploy': 'cap',
    };
    for (const [c, n] of Object.entries(forms)) { const r = dd.devRiskInfo(d, c); assert.ok((r.unresolved || []).includes(n), `${c}: ${JSON.stringify(r)}`); }
    // nessun falso allarme: variabili e cicli con quei nomi, un messaggio
    const r = dd.devRiskInfo(d, 'bash deploy-dev.sh');
    assert.deepStrictEqual([r.risk, r.unresolved], [null, undefined], JSON.stringify(r));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R8-3 turbo dopo cinque motivi non seguiti: la guardia sui package.json dei pacchetti resta (campo ws, non i motivi troncati)', async () => {
  const web = s => JSON.stringify({ name: 'web', scripts: { deploy: s } }, null, 2);
  const d = repo({ 'deploy-dev.sh': '#!/bin/bash\n' + [1, 2, 3, 4, 5].map(i => `bash ~/x${i}.sh`).join('\n') + '\nnpx turbo run deploy\n', 'apps/web/package.json': web('vercel deploy --yes') });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r8h-'), 'deploy.json');
  try {
    const info = dd.devRiskInfo(d, 'bash deploy-dev.sh');
    assert.ok(!(info.unresolved || []).includes('turbo') && (info.ws || []).includes('turbo'), JSON.stringify(info));
    fs.writeFileSync(djPath, JSON.stringify({ devOk: sh(d, 'rev-parse', 'HEAD') }));
    const h = maatMerge(d, 'A', { 'apps/web/package.json': web('vercel deploy --prod --yes') });
    assert.deepStrictEqual((await ext._deployTouched(d, 'bash deploy-dev.sh', djPath, h)).files, ['apps/web/package.json']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R8-4 con turbo/nx contano gli script dei package.json dei pacchetti, non exports o type; project.json solo con nx e non nel codice', async () => {
  const pkg = (o = {}) => JSON.stringify({ name: 'ui', scripts: { build: 'tsc' }, ...o }, null, 2);
  const d = repo({ 'packages/ui/package.json': pkg(), 'apps/web/project.json': '{}', 'apps/web/src/data/project.json': '{}' });
  const ext = loadExt(d);
  const djPath = path.join(tmp('maat-r8h-'), 'deploy.json');
  try {
    const ok = () => fs.writeFileSync(djPath, JSON.stringify({ devOk: sh(d, 'rev-parse', 'HEAD') }));
    ok();
    let h = maatMerge(d, 'exp', { 'packages/ui/package.json': pkg({ exports: './x.js', type: 'module' }), 'apps/web/src/data/project.json': '{"a":1}' });
    // revisione del ciclo 11: con nx un project.json conta anche sotto src/ (escluse solo le fixture); con turbo no
    assert.deepStrictEqual((await ext._deployTouched(d, 'npx nx run web:deploy', djPath, h)).files, ['apps/web/src/data/project.json']);
    assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, []);
    ok();
    // un project.json più in fondo, fuori dal codice: conta solo con nx
    h = maatMerge(d, 'deep', { 'tools/gen/project.json': '{"x":1}' });
    assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files, []);
    assert.deepStrictEqual((await ext._deployTouched(d, 'npx nx run web:deploy', djPath, h)).files, ['tools/gen/project.json']);
    ok();
    h = maatMerge(d, 'scr', { 'packages/ui/package.json': pkg({ exports: './x.js', type: 'module', scripts: { build: 'tsc', deploy: 'x' } }), 'apps/web/project.json': '{"t":1}' });
    assert.deepStrictEqual((await ext._deployTouched(d, 'npx nx run web:deploy', djPath, h)).files.sort(), ['apps/web/project.json', 'packages/ui/package.json']);
    // con turbo: apps/web/project.json conta lo stesso (in cima a un pacchetto è un file di rilascio, ciclo 6)
    assert.deepStrictEqual((await ext._deployTouched(d, 'npx turbo run deploy', djPath, h)).files.sort(), ['apps/web/project.json', 'packages/ui/package.json']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R8-5 include $(VAR): il valore scritto vale solo se assegnato una volta e non dalla riga di comando; con ?= resta da confermare', () => {
  const d = tmp('maat-r8m-');
  const mk = a => `${a}\ninclude $(CONFIG)\ndeploy-dev:\n\trsync -a dist/ web@$(HOST):/srv\n`;
  try {
    put(d, { 'config/dev.mk': 'HOST = 10.0.0.5\n', 'config/eu.mk': 'HOST = 10.0.0.9\n' });
    const at = (a, c = 'make deploy-dev') => { fs.writeFileSync(path.join(d, 'Makefile'), mk(a)); return dd.devRiskInfo(d, c); };
    const fixed = at('CONFIG := config/dev.mk');
    assert.ok(fixed.files.includes('config/dev.mk') && fixed.risk === null, JSON.stringify(fixed));
    // revisione del ciclo 9: il valore dato a make sulla riga di comando vince e si legge; l'ambiente non vince su «:=»
    const cli = at('CONFIG := config/dev.mk', 'make deploy-dev CONFIG=config/eu.mk');
    assert.ok(cli.files.includes('config/eu.mk') && !cli.files.includes('config/dev.mk'), JSON.stringify(cli));
    const envv = at('CONFIG := config/dev.mk', 'CONFIG=config/eu.mk make deploy-dev');
    assert.ok(envv.files.includes('config/dev.mk') && envv.risk === null, JSON.stringify(envv));
    const ovr = at('override CONFIG := config/dev.mk', 'make deploy-dev CONFIG=config/eu.mk');
    // revisione del ciclo 10: con override (una sola assegnazione) make usa il valore del Makefile
    assert.ok(!ovr.files.includes('config/eu.mk') && ovr.files.includes('config/dev.mk'), JSON.stringify(ovr));
    const twice = at('CONFIG = config/dev.mk\nCONFIG = config/eu.mk');
    assert.ok(!twice.files.includes('config/dev.mk') && twice.risk === 'ambiguous', JSON.stringify(twice));
    const plus = at('CONFIG = config/dev.mk\nCONFIG += config/eu.mk');
    assert.strictEqual(plus.risk, 'ambiguous', JSON.stringify(plus));
    const plusOnly = at('CONFIG += config/dev.mk');
    assert.ok(!plusOnly.files.includes('config/dev.mk') && plusOnly.risk === 'ambiguous', JSON.stringify(plusOnly));
    const soft = at('CONFIG ?= config/dev.mk');
    assert.ok(soft.files.includes('config/dev.mk') && soft.risk === 'ambiguous', JSON.stringify(soft));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R8-6 source di un .env con DEV e produzione: non rende «produzione» un comando che dice DEV, non entra nell\'impronta, ma conta per la guardia', () => {
  const d = tmp('maat-r8e-');
  try {
    put(d, { 'deploy-dev.sh': '#!/bin/bash\nsource .env\nrsync -a dist/ "$DEV_HOST:/srv"\n', '.env': 'DEV_HOST=dev.example.com\nPROD_HOST=prod.example.com\nAPP_ENV=production\nTOKEN=a\n' });
    const a = dd.devRiskInfo(d, 'bash deploy-dev.sh');
    assert.ok(a.risk === null && a.files.includes('.env'), JSON.stringify(a));
    fs.writeFileSync(path.join(d, '.env'), 'DEV_HOST=dev.example.com\nPROD_HOST=prod.example.com\nAPP_ENV=production\nTOKEN=b\n');
    assert.strictEqual(dd.devRiskInfo(d, 'bash deploy-dev.sh').key, a.key, 'un token ruotato non cambia l\'impronta');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R8-7 script senza estensione dietro prefissi ripetuti e binari del progetto: letti o almeno segnati', () => {
  const d = tmp('maat-r8x-');
  try {
    put(d, { 'tools/ship': '#!/bin/bash\nrsync -a dist/ web@staging:/srv\n', 'tools/bin-ship': 'ELF\0\0\0 binary' });
    for (const c of ['env FOO=1 tools/ship', 'nohup sudo tools/ship', 'FOO=1 env BAR=2 exec tools/ship']) assert.ok(dd.devRiskInfo(d, c).files.includes('tools/ship'), c);
    assert.ok(dd.devRiskInfo(d, 'tools/bin-ship --dev').files.includes('tools/bin-ship'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
