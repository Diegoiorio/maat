'use strict';
require('./lang-it');
// Riconoscimento dei comandi dei test (lib/detect-tests.js): monorepo, linguaggi, sottocartelle, fiducia e scelta;
// la verifica con un esecutore finto; le voci di «Da sistemare» che ne nascono (lib/env.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const DT = require('../lib/detect-tests');
const E = require('../lib/env');

// Un progetto finto: { 'percorso/file': contenuto } (un oggetto diventa JSON).
function repo(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-detect-')));
  const dir = path.join(root, 'negozio');
  fs.mkdirSync(dir);
  for (const [f, c] of Object.entries(files)) {
    const p = path.join(dir, ...f.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof c === 'string' ? c : JSON.stringify(c));
  }
  return dir;
}
const cmds = cs => cs.map(c => c.command);
const decideOf = files => DT.decide(DT.scan(repo(files)));

test('monorepo con due parti: frontend con vitest e backend con pytest in sottocartelle ⇒ due suite sicure', () => {
  const d = decideOf({
    'modules/app/package.json': { scripts: { test: 'vitest run', dev: 'nuxt dev' }, devDependencies: { vitest: '1', nuxt: '3' } },
    'modules/api/pytest.ini': '[pytest]\n', 'modules/api/tests/test_api.py': 'def test_x(): pass\n',
    'README.md': '# negozio\n',
  });
  assert.strictEqual(d.mode, 'suites');
  assert.deepStrictEqual(cmds(d.picks).sort(), ['cd modules/api && python -m pytest -q', 'cd modules/app && npm test']);
  const suites = DT.toSuites(d.picks);
  assert.deepStrictEqual(suites.map(s => s.name).sort(), ['Pytest (modules/api)', 'Vitest (modules/app)']);
  assert.strictEqual(suites.find(s => /api/.test(s.name)).kind, 'backend');
  assert.strictEqual(suites.find(s => /app/.test(s.name)).kind, 'frontend', 'nuxt fra le dipendenze: frontend');
  const api = d.picks.find(c => c.eco === 'python');
  assert.strictEqual(api.list, 'cd modules/api && python -m pytest --collect-only -q', 'si verifica senza eseguire i test');
  assert.strictEqual(d.picks.find(c => c.eco === 'node').list, 'cd modules/app && npx --no-install vitest list', 'npx senza scaricare niente');
});

test('monorepo JavaScript: turbo, pnpm, workspaces di npm, nx e lerna lanciano tutti i pacchetti dalla radice', () => {
  const turbo = decideOf({ 'package.json': { private: true, workspaces: ['packages/*'] }, 'pnpm-lock.yaml': '', 'turbo.json': { tasks: { test: {}, build: {} } }, 'packages/a/package.json': { scripts: { test: 'jest' } } });
  assert.strictEqual(turbo.mode, 'single');
  assert.deepStrictEqual(cmds(turbo.picks), ['pnpm exec turbo run test'], 'il pacchetto è già coperto dal comando del monorepo');
  const pnpm = decideOf({ 'package.json': { private: true }, 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n", 'pnpm-lock.yaml': '', 'apps/web/package.json': { scripts: { test: 'vitest' } } });
  assert.deepStrictEqual([pnpm.mode, ...cmds(pnpm.picks)], ['single', 'pnpm -r --if-present test']);
  const npmWs = decideOf({ 'package.json': { private: true, workspaces: ['packages/*'] }, 'package-lock.json': '{}', 'packages/a/package.json': { scripts: { test: 'mocha' } } });
  assert.deepStrictEqual([npmWs.mode, ...cmds(npmWs.picks)], ['single', 'npm test --workspaces --if-present']);
  const nx = decideOf({ 'package.json': { private: true }, 'nx.json': {}, 'libs/x/package.json': { scripts: { test: 'jest' } } });
  assert.deepStrictEqual(cmds(nx.picks), ['npx --no-install nx run-many -t test']);
  const lerna = decideOf({ 'package.json': { private: true }, 'lerna.json': { packages: ['packages/*'] }, 'yarn.lock': '', 'packages/a/package.json': { scripts: { test: 'ava' } } });
  assert.deepStrictEqual(cmds(lerna.picks), ['yarn lerna run test'], 'con yarn: yarn <programma>');
  // lo script «test» della radice vince ed è sicuro
  const root = decideOf({ 'package.json': { scripts: { test: 'turbo run test' }, workspaces: ['packages/*'] }, 'packages/a/package.json': { scripts: { test: 'jest' } } });
  assert.deepStrictEqual([root.mode, ...cmds(root.picks)], ['single', 'npm test']);
  assert.strictEqual(root.picks[0].aggregate, true);
  assert.strictEqual(root.picks[0].list, null, 'un comando di monorepo non ha un elenco: si prova davvero');
});

test('un linguaggio per volta: comando, come elencare i test e motivo', () => {
  const one = files => { const d = decideOf(files); assert.strictEqual(d.mode, 'single', JSON.stringify(files) + ' → ' + d.mode); return d.picks[0]; };
  const t = [
    [{ 'go.mod': 'module x\n', 'a_test.go': 'package x\n' }, 'go test ./...', 'go test -list . ./...'],
    [{ 'Cargo.toml': '[package]\nname = "x"\n' }, 'cargo test', 'cargo test -- --list'],
    [{ 'Cargo.toml': '[workspace]\nmembers = ["a"]\n' }, 'cargo test --workspace', 'cargo test --workspace -- --list'],
    [{ 'pom.xml': '<project/>' }, 'mvn -q test', null],
    [{ 'x.sln': '', 'x.Tests.csproj': '<Project><PackageReference Include="Microsoft.NET.Test.Sdk"/></Project>' }, 'dotnet test', 'dotnet test --list-tests'],
    [{ '.rspec': '--require spec_helper\n', 'Gemfile': '' }, 'bundle exec rspec', 'bundle exec rspec --dry-run'],
    [{ 'phpunit.xml.dist': '<phpunit/>', 'composer.json': {} }, 'php vendor/bin/phpunit', 'php vendor/bin/phpunit --list-tests'],
    [{ 'composer.json': { scripts: { test: 'pest' } } }, 'composer test', null],
    [{ 'mix.exs': 'defmodule X do end\n' }, 'mix test', null],
    [{ 'deno.json': '{}' }, 'deno test', null],
    [{ 'manage.py': '' }, 'python manage.py test', null],
    [{ 'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"\n' }, 'python -m pytest -q', 'python -m pytest --collect-only -q'],
    [{ 'setup.cfg': '[tool:pytest]\n' }, 'python -m pytest -q', 'python -m pytest --collect-only -q'],
    [{ 'tox.ini': '[pytest]\n' }, 'python -m pytest -q', 'python -m pytest --collect-only -q'],
    [{ 'tests/test_a.py': '', 'requirements-dev.txt': 'pytest\n' }, 'python -m pytest -q', 'python -m pytest --collect-only -q'],
    [{ 'Makefile': 'build:\n\tcc x.c\ntest:\n\t./t\n' }, 'make test', 'make -n test'],
    [{ 'package.json': { scripts: { test: 'node --test' } } }, 'npm test', null],
    [{ 'package.json': { scripts: { test: 'jest' } }, 'yarn.lock': '' }, 'yarn test', 'yarn jest --listTests'],
    [{ 'package.json': { packageManager: 'bun@1.1.0', scripts: { test: 'bun test' } } }, 'bun test', null],
    [{ 'package.json': { devDependencies: { vitest: '1' } }, 'vitest.config.ts': 'export default {}' }, 'npx --no-install vitest run', 'npx --no-install vitest list'],
  ];
  for (const [files, cmd, list] of t) {
    const c = one(files);
    assert.strictEqual(c.command, cmd, JSON.stringify(files));
    assert.strictEqual(c.list, list, cmd);
    // il Makefile da solo vale come sicuro nella scelta (decide), non nel candidato
    assert.ok(c.why && c.confidence >= (c.eco === 'make' ? 0.75 : DT.HIGH), `${cmd}: motivo e fiducia (${c.confidence})`);
  }
  // Gradle: con il wrapper si usa il wrapper (su Windows gradlew.bat)
  const g = one({ 'build.gradle.kts': '', 'gradlew': '', 'gradlew.bat': '' });
  assert.strictEqual(g.command, process.platform === 'win32' ? 'gradlew.bat test' : './gradlew test');
  // uno script «test» finto (quello di npm init) non conta
  assert.strictEqual(decideOf({ 'package.json': { scripts: { test: 'echo "Error: no test specified" && exit 1' } } }).mode, 'none');
});

test('ambiguità e fiducia: candidati deboli ⇒ si sceglie, con il più probabile preselezionato; più in basso vale meno', () => {
  // solo pytest fra le dipendenze, nessun file di test: non è abbastanza
  const weak = decideOf({ 'pyproject.toml': '[project]\ndependencies = ["pytest"]\n' });
  assert.strictEqual(weak.mode, 'ambiguous');
  assert.strictEqual(weak.picks[0].command, 'python -m pytest -q');
  // troppe parti (5 pacchetti senza un comando che li lanci tutti): si sceglie
  const many = {};
  for (const n of ['a', 'b', 'c', 'd', 'e']) many[`svc-${n}/go.mod`] = 'module x\n';
  const m = decideOf(many);
  assert.strictEqual(m.mode, 'ambiguous');
  assert.strictEqual(m.alternatives.length, 4);
  // gli end-to-end non diventano mai suite da sole
  const e2e = decideOf({ 'package.json': { scripts: { 'test:e2e': 'playwright test' } } });
  assert.strictEqual(e2e.mode, 'ambiguous');
  assert.strictEqual(e2e.picks[0].onDemand, true);
  assert.strictEqual(decideOf({ 'README.md': 'niente' }).mode, 'none');
  // stessa cosa, più a fondo: fiducia più bassa; in ordine dal più sicuro
  const cs = DT.scan(repo({ 'go.mod': 'module x\n', 'a_test.go': '', 'tools/gen/go.mod': 'module y\n' }));
  assert.deepStrictEqual(cs.map(c => [c.command, c.confidence]), [['go test ./...', 0.95], ['cd tools/gen && go test ./...', 0.79]]);
  assert.strictEqual(DT.decide(cs).mode, 'single', 'la cartella sotto è già coperta da go test ./...');
  // uno script del progetto assorbe pytest della stessa cartella; un Makefile da solo è sicuro, accanto ad altri no
  assert.deepStrictEqual(cmds(decideOf({ 'api/run_tests.sh': '', 'api/pytest.ini': '' }).picks), ['cd api && bash run_tests.sh']);
  assert.deepStrictEqual(cmds(decideOf({ 'Makefile': 'test:\n\tgo test\n', 'go.mod': 'module x\n' }).picks), ['go test ./...']);
});

test('suggerimenti per la gestione delle suite: senza doppioni, dal più probabile, con la fiducia nel motivo', () => {
  const old = [{ name: 'Test', command: 'npm test', kind: null, onDemand: false, why: 'vecchio' }, { name: 'Build', command: 'npm run build', kind: 'build', onDemand: false, why: 'build' }];
  const cands = DT.scan(repo({ 'package.json': { scripts: { test: 'vitest' } }, 'api/pytest.ini': '' }));
  const m = DT.mergeSuggestions(old, cands);
  assert.deepStrictEqual(m.map(x => x.command), ['npm test', 'cd api && python -m pytest -q', 'npm run build']);
  assert.match(m[0].why, /fiducia 95%/);
});

// Un esecutore finto: per ogni comando la risposta { code, tail, timedOut? }; registra cosa ha eseguito e dove.
function fakeRun(answers) {
  const calls = [];
  const run = async (dir, command, o) => { calls.push({ dir, command, timeoutMs: o && o.timeoutMs }); const a = answers[command] || { code: 127, tail: `sh: ${command}: command not found` }; return { code: a.code, ok: a.code === 0 && !a.timedOut, tail: a.tail || '', ms: 5, timedOut: !!a.timedOut }; };
  return { run, calls };
}

test('verifica: prima l\'elenco dei test, poi una corsa vera breve; capisce «non esiste» da «test rossi»', async () => {
  const c = { command: 'python -m pytest -q', list: 'python -m pytest --collect-only -q' };
  let f = fakeRun({ [c.list]: { code: 0, tail: 'tests/test_a.py::test_x\n1 test collected' } });
  let r = await DT.verify('/r/negozio', c, f.run);
  assert.deepStrictEqual([r.ok, r.how], [true, 'list']);
  assert.deepStrictEqual(f.calls.map(x => [x.dir, x.command]), [['/r/negozio', c.list]], 'solo l\'elenco, niente test eseguiti');
  f = fakeRun({ [c.list]: { code: 1, tail: '/usr/bin/python: No module named pytest' } });
  r = await DT.verify('/r/negozio', c, f.run);
  assert.strictEqual(r.ok, false); assert.match(r.reason, /non si trova: .*No module named pytest/);
  assert.strictEqual(f.calls.length, 1, 'programma assente: inutile provare la corsa');
  f = fakeRun({ [c.list]: { code: 5, tail: 'collected 0 items\nno tests ran' } });
  assert.match((await DT.verify('/r', c, f.run)).reason, /nessun test trovato/);
  // l'elenco non riesce per altri motivi (versione senza «list»): si prova la corsa vera, con un tempo breve
  const v = { command: 'npm test', list: 'npx --no-install vitest list' };
  f = fakeRun({ [v.list]: { code: 1, tail: 'Unknown option list' }, 'npm test': { code: 0, tail: 'Test Files 3 passed\nTests 12 passed' } });
  r = await DT.verify('/r', v, f.run, { runTimeoutMs: 1234 });
  assert.deepStrictEqual([r.ok, r.how], [true, 'run']);
  assert.deepStrictEqual(f.calls.map(x => x.command), [v.list, 'npm test']);
  assert.strictEqual(f.calls[1].timeoutMs, 1234);
  // la corsa vera dura troppo: parte e lavora, va bene
  f = fakeRun({ 'npm test': { code: null, timedOut: true, tail: 'running…' } });
  r = await DT.verify('/r', { command: 'npm test' }, f.run);
  assert.deepStrictEqual([r.ok, r.how], [true, 'started']);
  // test rossi: il comando è giusto
  f = fakeRun({ 'npm test': { code: 1, tail: 'Tests: 2 failed, 10 passed' } });
  r = await DT.verify('/r', { command: 'npm test' }, f.run);
  assert.deepStrictEqual([r.ok, r.red], [true, true]);
  // script mancante, programma mancante (anche su Windows), uscita strana
  for (const tail of ['npm ERR! Missing script: "test"', "'pytest' is not recognized as an internal or external command", 'sh: 1: vitest: not found in PATH']) {
    f = fakeRun({ 'npm test': { code: 1, tail } });
    assert.strictEqual((await DT.verify('/r', { command: 'npm test' }, f.run)).ok, false, tail);
  }
  f = fakeRun({ 'npm test': { code: 2, tail: 'boh\nqualcosa è andato storto' } });
  r = await DT.verify('/r', { command: 'npm test' }, f.run);
  assert.strictEqual(r.ok, false); assert.match(r.reason, /codice 2: qualcosa è andato storto/);
});

test('autoConfigure: verifica ogni parte; se il primo non risponde prova il successivo della stessa cartella', async () => {
  const dir = repo({ 'web/package.json': { scripts: { test: 'vitest run', 'test:unit': 'vitest run unit' } }, 'api/pytest.ini': '' });
  const f = fakeRun({
    'cd web && npx --no-install vitest list': { code: 1, tail: "'vitest' is not recognized as an internal or external command" },
    'cd api && python -m pytest --collect-only -q': { code: 0, tail: '3 tests collected' },
  });
  const r = await DT.autoConfigure(dir, f.run);
  assert.strictEqual(r.mode, 'single', 'il frontend non risponde: resta il backend');
  assert.deepStrictEqual(r.suites, [{ name: 'Pytest (api)', command: 'cd api && python -m pytest -q', kind: 'backend' }]);
  assert.deepStrictEqual(r.failed.map(x => x.cand.command), ['cd web && npm test', 'cd web && npm run test:unit'], 'provati i due della cartella web');
  assert.ok(f.calls.every(c => c.dir === dir), 'sempre nella cartella principale');
  const ok = fakeRun({ 'cd web && npx --no-install vitest list': { code: 0, tail: 'a.test.ts' }, 'cd api && python -m pytest --collect-only -q': { code: 0, tail: '1 test collected' } });
  const r2 = await DT.autoConfigure(dir, ok.run);
  assert.strictEqual(r2.mode, 'suites');
  assert.deepStrictEqual(r2.suites.map(s => s.command).sort(), ['cd api && python -m pytest -q', 'cd web && npm test']);
  // ambiguo: niente si prova da solo
  const amb = await DT.autoConfigure(repo({ 'pyproject.toml': '[project]\ndependencies = ["pytest"]\n' }), fakeRun({}).run);
  assert.strictEqual(amb.mode, 'ambiguous');
});

test('«Nessun comando per i test»: cosa ho trovato, con la correzione giusta per ogni caso', () => {
  const base = { maat: { version: '2.1.0', scope: 'user' }, git: '2.45.0', claude: { path: '/x', found: true }, testCommand: '' };
  const t = det => E.checks({ ...base, testsDetected: det }).find(x => x.key === 'tests');
  const one = t({ mode: 'single', picks: [{ command: 'cd api && python -m pytest -q', why: 'pytest.ini in api configura pytest' }] });
  assert.deepStrictEqual([one.auto, one.autoLabel, one.action], ['tests', 'Configura automaticamente', 'setTestCommand']);
  assert.match(one.text, /ho trovato cd api && python -m pytest -q/);
  const two = t({ mode: 'suites', picks: [{ command: 'cd a && npm test' }, { command: 'cd b && go test ./...' }] });
  assert.match(two.text, /più parti.*cd a && npm test · cd b && go test/);
  const amb = t({ mode: 'ambiguous', count: 3, picks: [{ command: 'make test', why: 'Makefile' }] });
  assert.deepStrictEqual([amb.auto, amb.autoLabel], ['tests', 'Scegli e verifica…']);
  const none = t({ mode: 'none', picks: [] });
  assert.strictEqual(none.auto, undefined, 'niente trovato: resta la scelta a mano');
  assert.strictEqual(t(undefined).action, 'setTestCommand');
});

test('cache della scansione: stessa risposta finché non scade o non la si chiede di nuovo', () => {
  const dir = repo({ 'go.mod': 'module x\n', 'api/.keep': '' });
  DT._reset();
  assert.strictEqual(DT.scanCached(dir).length, 1);
  fs.writeFileSync(path.join(dir, 'api', 'pytest.ini'), ''); // la radice non cambia data
  assert.strictEqual(DT.scanCached(dir).length, 1, 'dalla cache');
  assert.strictEqual(DT.scanCached(dir, { force: true }).length, 2, 'rifatta a richiesta');
  assert.strictEqual(DT.scanCached(dir, { ttlMs: -1 }).length, 2, 'scaduta');
});
