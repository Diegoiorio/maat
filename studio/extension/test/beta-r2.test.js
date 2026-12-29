'use strict';
require('./lang-it');
// Ciclo 2 di revisione (0.19.4): pacchetti non trovati nei comandi di DEV, messaggi scritti nel terminale, firme con le
// cartelle temporanee, rifiuti temporanei dell'unione automatica.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const dd = require('../lib/deploy-detect');
const FX = require('../lib/fix');
const CP = require('../lib/checkpoints');
const ROOT = path.join(__dirname, '..');
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function proj(files) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-r2-')));
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
  return d;
}

test('R2-1 un pacchetto che non si trova, o tutti i pacchetti, è codice non letto: ambiguo anche con un nome DEV', () => {
  // i workspace in due livelli (packages/*/*): il pacchetto «web» c'è ma non si individua, e il suo script pubblica in prod
  const d = proj({
    'package.json': JSON.stringify({ name: 'root', workspaces: ['packages/*/*'] }),
    'packages/apps/web/package.json': JSON.stringify({ name: 'web', scripts: { 'deploy:dev': 'vercel deploy --prod --yes' } }),
  });
  try {
    for (const cmd of ['npm run deploy:dev -w web', 'npm run deploy:dev --workspaces', 'pnpm -r run deploy:dev']) {
      const r = dd.devRiskInfo(d, cmd);
      assert.ok(r.risk === 'ambiguous' || r.risk === 'prod', `«${cmd}» partirebbe da solo su DEV: ${JSON.stringify(r)}`);
    }
    // lo stesso pacchetto dove si trova: si legge, ed è produzione
    const e = proj({ 'package.json': JSON.stringify({ name: 'root', workspaces: ['packages/*'] }), 'packages/web/package.json': JSON.stringify({ name: 'web', scripts: { 'deploy:dev': 'vercel deploy --prod --yes' } }) });
    assert.strictEqual(dd.devRiskInfo(e, 'npm run deploy:dev -w web').risk, 'prod');
    fs.rmSync(e, { recursive: true, force: true });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R2-2 le firme: un file direttamente nella cartella temporanea e una cartella «tmp» del progetto restano col loro nome', () => {
  const n = FX.sigNormalizer(null);
  assert.notStrictEqual(n('FileNotFoundError: /tmp/config.json'), n('FileNotFoundError: /tmp/secrets.json'));
  assert.notStrictEqual(n('Error in /repo/test/tmp/a.test.js'), n('Error in /repo/test/tmp/b.test.js'));
  assert.strictEqual(n("ENOENT '/tmp/maat-abc/f.json'"), n("ENOENT '/tmp/maat-xyz/f.json'"));
});

test('R2-3 macOS: la cartella temporanea di sistema (dentro /var/folders) e la sua cartella casuale', { skip: process.platform === 'win32' }, () => {
  // os.tmpdir() di macOS, simulata con TMPDIR in un processo a parte (la regola si costruisce al caricamento)
  const code = `const n = require(${JSON.stringify(path.join(ROOT, 'lib', 'fix.js'))}).sigNormalizer(null); process.stdout.write(JSON.stringify([n("ENOENT '/var/folders/ab/cd123/T/tmp-111/f.json'"), n("ENOENT '/var/folders/ab/cd123/T/tmp-222/f.json'")]))`;
  const [a, b] = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TMPDIR: '/var/folders/ab/cd123/T/' }, encoding: 'utf8' }));
  assert.strictEqual(a, b, `${a} ≠ ${b}`);
  assert.match(a, /<tmp>\/f\.json/);
});

async function taskWt() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-r2w-')));
  sh(repo, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, '.maat', 'studio'), { recursive: true });
  return { repo, id: 't1' };
}
const age = (f, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(f, t, t); };

test('R2-4 messaggio scritto nel terminale: al lavoro finché lo stato non è riscritto, o fino a 6 minuti dall\'ultimo segno di vita (ciclo 3)', async () => {
  const { repo, id } = await taskWt();
  try {
    const st = path.join(repo, '.maat', 'status.json'), pf = path.join(repo, '.maat', 'studio', 'prompt.json'), af = path.join(repo, '.maat', 'studio', 'activity.json');
    const pre = path.join(repo, '.maat', 'studio', 'pre');
    fs.writeFileSync(st, JSON.stringify({ step: 'done', state: 'done' })); age(st, 30 * 60000);
    await CP.markAgent(repo, id, true);
    fs.writeFileSync(pf, '{}');
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'appena scritto');
    // ciclo 3: 3 minuti senza nessun segno (un turno che pensa a lungo): ancora al lavoro (prima del ciclo 3: dopo 90 s no)
    age(pf, 3 * 60000);
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 20 * 60000, tool: 'Read' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'turno senza segni da 3 minuti: non si unisce a metà');
    // 10 minuti fa, l'agente ha usato uno strumento un minuto fa: lavora ancora
    age(pf, 10 * 60000);
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 60000, tool: 'Bash' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'turno lungo con attività');
    // 10 minuti fa, attività vecchia, ma uno strumento avviato dopo il messaggio e non finito (8 minuti: una build lunga)
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 9 * 60000, tool: 'Bash' }));
    fs.mkdirSync(pre, { recursive: true });
    const pt = path.join(pre, 'toolu_1.json');
    fs.writeFileSync(pt, JSON.stringify({ tool_name: 'Bash' })); age(pt, 8 * 60000);
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'strumento in corso: al lavoro');
    // uno strumento rimasto da prima dello stato e del messaggio non conta (ciclo 5: dentro il tetto di 30 minuti e con
    // l'attività vicina, così conta solo il confronto con l'ora del messaggio e dello stato)
    age(st, 20 * 60000); age(pt, 25 * 60000);
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 21 * 60000, tool: 'Bash' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'strumento di prima del messaggio: non conta');
    fs.rmSync(pt);
    // 7 minuti senza nessun segno dopo il messaggio: la risposta è finita
    age(pf, 7 * 60000);
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 20 * 60000, tool: 'Read' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'nessun segno da 7 minuti: non più al lavoro');
    // lo stato riscritto dopo il messaggio chiude il turno subito
    fs.writeFileSync(pf, '{}'); age(pf, 60000);
    fs.writeFileSync(st, JSON.stringify({ step: 'done', state: 'done', updated: new Date().toISOString() }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'stato riscritto dopo il messaggio');
    await CP.markAgent(repo, id, false);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('R3-3 lo script (o la regola di make) che manca nella cartella indicata non si legge dalla radice: è codice non letto', () => {
  const d = proj({
    'package.json': JSON.stringify({ name: 'root', workspaces: ['apps/*'], scripts: { 'deploy:dev': 'echo radice' } }),
    'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { build: 'echo build' } }),
    'Makefile': 'deploy-dev:\n\techo radice\n',
    'sub/Makefile': 'include ../ops/remote.mk\nbuild:\n\techo build\n',
  });
  try {
    for (const cmd of ['npm run deploy:dev -w apps/web', 'make -C sub deploy-dev']) {
      const r = dd.devRiskInfo(d, cmd);
      assert.strictEqual(r.risk, 'ambiguous', `«${cmd}» letto dalla radice e fatto partire da solo: ${JSON.stringify(r)}`);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('R2-5 rifiuti dell\'unione automatica: si riprova a ogni giro solo per quelli che passano da soli; le corse rifatte portano gli errori', () => {
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const set = /const AUTO_TRANSIENT = new Set\(\[([^\]]+)\]\)/.exec(ext);
  assert.ok(set, 'elenco dei rifiuti temporanei');
  const keys = [...set[1].matchAll(/'((?:\\'|[^'])+)'/g)].map(m => m[1]);
  assert.deepStrictEqual(keys.length, 5);
  for (const k of keys) assert.ok(ext.includes(`LK('${k}')`), `«${k}» è davvero un motivo di autoMergeRevoked`);
  for (const k of ['l\\\'unione automatica è stata spenta', 'la task è stata tolta', 'è una proposta alternativa: si sceglie a mano', 'i test non sono più saltati']) assert.ok(!keys.includes(k), `«${k}» non passa da solo`);
  // (0.19.6) prima il rifiuto «git non risponde» (gitMute: stop temporaneo con il suo motivo), poi gli altri temporanei
  assert.match(ext, /if \(w\) \{ if \(w\.k === GIT_MUTE\) return gitMute\(p, t\); if \(AUTO_TRANSIENT\.has\(w\.k\)\) autoSeen\.delete\(t\.id\); return false; \}/);
  assert.match(ext, /r\.counts === 'v8' \|\| r\.counts === 'v9' \? \{ \.\.\.e, passed: r\.passed \?\? null, failed: r\.failed \?\? null, \.\.\.\(typeof r\.errors === 'number' \? \{ errors: r\.errors \} : \{\}\)/);
  // i test avviati dal passaggio «al lavoro → fatta» non si riavviano nel giro di correzione dello stesso aggiornamento
  assert.match(ext, /get\('autoTests', true\) && doneTestsQueued\.add\(`\$\{p\.repo\}\|\$\{t\.id\}`\)\) setTimeout\(/);
  assert.match(ext, /if \(doneTestsQueued\.delete\(k\)\) \{ fixRerun\.add\(`\$\{k\}\|\$\{tf\.at\}`\); continue; \}/);
});

// Ciclo 4: un passo di produzione aggiunto dopo il salvataggio in codice che prima non si leggeva (script pre/post di npm,
// file inclusi e regole a pattern di make, moduli importati da uno script) cambia l'impronta e il rischio: DEV non parte da solo.
test('R4-1 pre/post di npm, include e pattern di make, import degli script: la produzione aggiunta dopo il salvataggio si vede', () => {
  const put = (d, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } };
  const cases = [
    ['npm post', { 'package.json': JSON.stringify({ scripts: { 'deploy:staging': 'vercel' } }) }, { 'package.json': JSON.stringify({ scripts: { 'deploy:staging': 'vercel', 'postdeploy:staging': 'vercel --prod' } }) }, 'npm run deploy:staging'],
    ['npm pre', { 'package.json': JSON.stringify({ scripts: { 'deploy:staging': 'vercel' } }) }, { 'package.json': JSON.stringify({ scripts: { 'deploy:staging': 'vercel', 'predeploy:staging': 'rsync -a dist/ u@prod.example.com:/srv' } }) }, 'npm run deploy:staging'],
    ['make include', { 'Makefile': 'include deploy.mk\n', 'deploy.mk': 'deploy-dev:\n\trsync -a dist/ u@staging.example.com:/srv\n' }, { 'deploy.mk': 'deploy-dev:\n\trsync -a dist/ u@prod.example.com:/srv\n' }, 'make deploy-dev'],
    ['make pattern', { 'Makefile': 'deploy-%:\n\t./push.sh $*\n' }, { 'Makefile': 'deploy-%:\n\t./push.sh production\n' }, 'make deploy-dev'],
    ['node require', { 'deploy-dev.js': 'const t = require("./target");\n', 'target.js': 'module.exports = "staging"\n' }, { 'target.js': 'module.exports = "production"\n' }, 'node deploy-dev.js'],
    ['python import', { 'deploy_dev.py': 'from .settings import HOST\n', 'settings.py': 'HOST = "staging.example.com"\n' }, { 'settings.py': 'HOST = "prod.example.com"  # production\n' }, 'python deploy_dev.py'],
    ['make -f con include', { 'Makefile': 'x:\n', 'ops/d.mk': 'include ops/real.mk\n', 'ops/real.mk': 'deploy-dev:\n\techo\n' }, { 'ops/real.mk': 'deploy-dev:\n\trsync -a . u@prod.example.com:/\n' }, 'make -f ops/d.mk deploy-dev'],
  ];
  for (const [name, before, after, cmd] of cases) {
    const d = proj(before);
    try {
      const a = dd.devRiskInfo(d, cmd);
      put(d, after);
      const z = dd.devRiskInfo(d, cmd);
      // come devCheck: parte da solo solo se l'impronta è la stessa, o se il rischio non è produzione né ambiguo
      const goes = !(z.key !== a.key && (z.risk === 'prod' || z.risk === 'ambiguous'));
      assert.strictEqual(goes, false, `${name}: DEV partirebbe da solo (prima ${JSON.stringify(a)}, dopo ${JSON.stringify(z)})`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
  // senza produzione: niente falsi allarmi per gli stessi meccanismi
  const ok = [
    [{ 'package.json': JSON.stringify({ scripts: { 'deploy:staging': 'vercel', 'predeploy:staging': 'npm run build' } }) }, 'npm run deploy:staging'],
    [{ 'Makefile': 'include common.mk\ndeploy-dev: build\n\trsync -a dist/ u@staging.example.com:/srv\n', 'common.mk': 'build:\n\tnpm run build\n' }, 'make deploy-dev'],
    [{ 'deploy-dev.js': 'const cfg = require("./cfg");\nconst fs = require("fs");\n', 'cfg.js': 'module.exports = { host: "staging.example.com" }\n' }, 'node deploy-dev.js'],
  ];
  for (const [files, cmd] of ok) {
    const d = proj(files);
    try { const r = dd.devRiskInfo(d, cmd); assert.strictEqual(r.risk, null, `${cmd}: ${JSON.stringify(r)}`); } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
  // un import calcolato non si legge: non parte da solo senza conferma
  const d = proj({ 'deploy-dev.js': 'const env = process.argv[2];\nrequire("./targets/" + env);\n' });
  try { assert.strictEqual(dd.devRiskInfo(d, 'node deploy-dev.js').risk, 'ambiguous'); } finally { fs.rmSync(d, { recursive: true, force: true }); }
  assert.ok(dd.RULES >= 3, 'versione delle regole aumentata: le impronte salvate prima si rivedono');
});

test('R4-2 l\'agente ha scritto «fatta» e continua nello stesso turno: uno strumento avviato dopo lo stato e non finito lo tiene al lavoro', async () => {
  const { repo, id } = await taskWt();
  try {
    const st = path.join(repo, '.maat', 'status.json'), pre = path.join(repo, '.maat', 'studio', 'pre');
    fs.writeFileSync(st, JSON.stringify({ step: 'done', state: 'done' })); age(st, 5 * 60000);
    await CP.markAgent(repo, id, true);
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'fatta e niente in corso');
    fs.mkdirSync(pre, { recursive: true });
    const pt = path.join(pre, 'toolu_9.json');
    // lo strumento che ha scritto lo stato era cominciato prima: non conta
    fs.writeFileSync(pt, '{}'); age(pt, 5 * 60000 + 2000);
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'lo strumento che ha scritto lo stato non conta');
    // nemmeno se il suo file pre/ ha un'ora di poco dopo quella dello stato (margine di 1 s: orologi e scrittura)
    age(pt, 5 * 60000 - 500);
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'margine di 1 s');
    // uno strumento avviato dopo lo stato, ancora in corso
    age(pt, 60000);
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'strumento avviato dopo «fatta»: al lavoro');
    // finito (PostToolUse toglie il file)
    fs.rmSync(pt);
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'finito');
    await CP.markAgent(repo, id, false);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('R4-3 uno strumento rifiutato o interrotto (il suo file pre/ resta): non tiene la task al lavoro per sempre', async () => {
  const { repo, id } = await taskWt();
  try {
    const st = path.join(repo, '.maat', 'status.json'), af = path.join(repo, '.maat', 'studio', 'activity.json'), pre = path.join(repo, '.maat', 'studio', 'pre');
    fs.writeFileSync(st, JSON.stringify({ step: 'done', state: 'done' })); age(st, 50 * 60000);
    await CP.markAgent(repo, id, true);
    fs.mkdirSync(pre, { recursive: true });
    const pt = path.join(pre, 'toolu_r.json');
    fs.writeFileSync(pt, '{}');
    // avviato 20 minuti fa, e l'agente ha continuato a lavorare dopo (7 minuti fa): è stato rifiutato, non è in corso
    // (ciclo 5: un'attività di meno di 6 minuti fa, dopo lo stato, tiene al lavoro da sola: R5-4)
    age(pt, 20 * 60000);
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 7 * 60000, tool: 'Read' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'strumento lasciato indietro: non conta');
    // avviato 40 minuti fa e nessuna attività dopo: oltre il tetto di 30 minuti
    age(pt, 40 * 60000);
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 45 * 60000, tool: 'Read' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'oltre 30 minuti: non conta');
    // avviato 20 minuti fa, nessuna attività dopo (una build lunga): conta
    age(pt, 20 * 60000);
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'strumento lungo in corso: al lavoro');
    await CP.markAgent(repo, id, false);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// ---------- Ciclo 5 ----------
const withProj = (files, fn) => { const d = proj(files); try { return fn(d); } finally { fs.rmSync(d, { recursive: true, force: true }); } };
test('R5-1 Makefile comuni senza produzione: nessun falso allarme (prerequisiti-file, variabili, «|», «::», pattern, include con variabili)', () => {
  const R = 'rsync -a dist/ u@staging.example.com:/srv';
  const cases = [
    ['prerequisiti che sono file', { 'Makefile': `deploy-dev: requirements.txt dist/app.js .env docker-compose.yml\n\t${R}\n`, 'requirements.txt': 'x\n' }],
    ['variabile come prerequisito', { 'Makefile': `OBJS = a.o\nVENV = .venv\ndeploy-dev: $(OBJS) $(VENV)/bin/activate\n\t${R}\n` }],
    ['solo d\'ordine', { 'Makefile': `deploy-dev: build | dist\n\t${R}\nbuild:\n\tnpm run build\n` }],
    ['due punti doppi', { 'Makefile': `deploy-dev:: build\n\t${R}\nbuild:\n\tnpm run build\n` }],
    ['regola a pattern di compilazione', { 'Makefile': `%.o: %.c\n\tcc -c $<\ndeploy-dev: main.o\n\t${R}\n`, 'main.c': 'int main(){}\n' }],
    ['include con variabili', { 'Makefile': `-include $(DEPS)\ninclude $(wildcard *.mk)\nsinclude $(CONF)\ndeploy-dev:\n\t${R}\n` }],
  ];
  for (const [name, files] of cases) withProj(files, d => { const r = dd.devRiskInfo(d, 'make deploy-dev'); assert.strictEqual(r.risk, null, `${name}: ${JSON.stringify(r)}`); });
  // la regola con due punti doppi si segue davvero: la produzione nella sua ricetta si vede
  withProj({ 'Makefile': 'deploy-dev::\n\tnpx vercel deploy --prod --yes\n' }, d => assert.strictEqual(dd.devRiskInfo(d, 'make deploy-dev').risk, 'prod'));
  // un nome chiesto sulla riga di comando senza regola e che non è un file resta codice non letto
  withProj({ 'Makefile': 'build:\n\tnpm run build\n' }, d => { const r = dd.devRiskInfo(d, 'make deploy'); assert.ok((r.unresolved || []).includes('make deploy'), JSON.stringify(r)); });
});
test('R5-2 moduli importati: una mappa di destinazioni con DEV e produzione non rende «produzione» un comando che dice DEV; i cambi si vedono', () => {
  const CFG = 'module.exports = { dev: { host: "staging.example.com" }, production: { host: "prod.example.com" } };\n';
  for (const [files, cmd] of [
    [{ 'package.json': JSON.stringify({ scripts: { 'deploy:dev': 'node scripts/deploy.js dev' } }), 'scripts/deploy.js': 'const t = require("./config");\n', 'scripts/config.js': CFG }, 'npm run deploy:dev'],
    [{ 'deploy_dev.py': 'from settings import HOSTS\n', 'settings.py': 'HOSTS = {"dev": "staging", "production": "prod"}\n' }, 'python deploy_dev.py'],
  ]) withProj(files, d => { const r = dd.devRiskInfo(d, cmd); assert.notStrictEqual(r.risk, 'prod', `${cmd}: ${JSON.stringify(r)}`); });
  // il modulo entra nei file letti (la guardia dopo l'unione) e nell'impronta
  withProj({ 'deploy-dev.js': 'require("./cfg");\n', 'cfg.js': 'module.exports = "staging"\n' }, d => {
    const a = dd.devRiskInfo(d, 'node deploy-dev.js');
    assert.deepStrictEqual([a.risk, a.files.includes('cfg.js'), a.files.includes('deploy-dev.js')], [null, true, true], JSON.stringify(a));
    fs.writeFileSync(path.join(d, 'cfg.js'), 'module.exports = "staging2"\n');
    assert.notStrictEqual(dd.devRiskInfo(d, 'node deploy-dev.js').key, a.key, 'impronta cambiata con il modulo');
  });
  // un modulo che indica solo la produzione: ambiguo (conferma al salvataggio), mai «produzione» da solo (revisione del
  // ciclo 6: «NODE_ENV === 'production'» in una configurazione)
  withProj({ 'deploy-dev.js': 'require("./t");\n', 'deploy.js': 'require("./t");\n', 't.js': 'run("npx vercel deploy --prod --yes")\n' }, d => {
    assert.strictEqual(dd.devRiskInfo(d, 'node deploy-dev.js').risk, 'ambiguous');
    assert.strictEqual(dd.devRiskInfo(d, 'node deploy.js').risk, 'ambiguous');
  });
});
test('R5-3 import che saltavano in silenzio: «./x.js» per x.ts, cartella con package.json, «import os, target», relativo che non si trova', () => {
  const PROD = 'npx vercel deploy --prod --yes';
  const seen = [
    ['TypeScript ESM', { 'deploy-dev.mjs': 'import t from "./target.js";\n', 'target.ts': `export default "${PROD}";\n` }, 'node deploy-dev.mjs', 'target.ts'],
    ['cartella con main', { 'deploy-dev.js': 'require("./lib");\n', 'lib/package.json': JSON.stringify({ main: 'src/go.js' }), 'lib/src/go.js': `run("${PROD}")\n` }, 'node deploy-dev.js', 'lib/src/go.js'],
    ['python più nomi', { 'deploy_dev.py': 'import os, target\n', 'target.py': `CMD = "${PROD}"\n` }, 'python deploy_dev.py', 'target.py'],
  ];
  for (const [name, files, cmd, f] of seen) withProj(files, d => { const r = dd.devRiskInfo(d, cmd); assert.ok(r.files.includes(f) && ['ambiguous', 'prod'].includes(r.risk), `${name}: ${JSON.stringify(r)}`); });
  withProj({ 'deploy-dev.js': 'require("./manca");\n' }, d => { const r = dd.devRiskInfo(d, 'node deploy-dev.js'); assert.ok((r.unresolved || []).some(x => /manca/.test(x)), JSON.stringify(r)); });
  // nessun falso allarme: commenti e metodi con quel nome
  withProj({ 'deploy-dev.js': '// import (x) e require (y) nei commenti\n/* require(z) */\ndb.import(rows);\nobj.require(a);\n' }, d => { const r = dd.devRiskInfo(d, 'node deploy-dev.js'); assert.deepStrictEqual([r.risk, r.unresolved], [null, undefined], JSON.stringify(r)); });
  assert.ok(dd.RULES >= 4, 'regole aumentate dal ciclo 5');
});
test('R5-4 l\'agente ha scritto «fatta» e continua a leggere (Read, Grep: nessun file pre/): al lavoro fino a 6 minuti dall\'ultimo strumento', async () => {
  const { repo, id } = await taskWt();
  try {
    const st = path.join(repo, '.maat', 'status.json'), af = path.join(repo, '.maat', 'studio', 'activity.json');
    fs.writeFileSync(st, JSON.stringify({ step: 'done', state: 'done' })); age(st, 3 * 60000);
    await CP.markAgent(repo, id, true);
    // lo strumento che ha scritto lo stato finisce subito dopo: non conta
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 3 * 60000 + 2000, tool: 'Write' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'lo strumento dello stato non conta');
    fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 30000, tool: 'Read' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), true, 'legge dopo «fatta»: al lavoro');
    // stato riscritto dopo: di nuovo «fatta» vale
    fs.writeFileSync(st, JSON.stringify({ step: 'done', state: 'done' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'stato riscritto');
    // fermo da più di 6 minuti
    age(st, 20 * 60000); fs.writeFileSync(af, JSON.stringify({ at: Date.now() - 7 * 60000, tool: 'Grep' }));
    assert.strictEqual(await CP.sessionWorking(repo, id), false, 'fermo da più di 6 minuti');
    await CP.markAgent(repo, id, false);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
test('R5-7 una sola suite lanciata a parte: la stessa regola per il pannello e per l\'unione (non porta all\'unione, anche se è l\'unica)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const i = src.indexOf('async function runTests('), j = src.indexOf('\nasync function ', i + 10);
  const body = src.slice(i, j);
  assert.match(body, /const partial = !!only;/, 'una sola suite = parziale (MAAT-01, merge-proof)');
  assert.match(body, /testLive\.set\(k, \{[^\n]*\bpartial\b[,}]/, 'il pannello riceve lo stesso valore');
  assert.match(body, /finishTests\(p, t, results, \{[^}]*\bpartial \}\)/, 'l\'unione usa lo stesso valore');
});
