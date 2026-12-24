'use strict';
require('./lang-it');
// Percorsi con spazi, apostrofi, &, (, #, $, % e lettere accentate nei comandi dei test: il riconoscimento (lib/detect-tests.js,
// S.testCandidates), il comando mirato (lib/targeted.js) e la configurazione automatica (DT.autoConfigure, come la usa
// «Sistema tutto automaticamente» in lib/autofix-host.js). Su questo sistema i comandi si eseguono davvero con la shell
// di S.runCommand (sh); Windows (cmd.exe) e macOS si simulano con la piattaforma passata.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const SQ = require('../lib/shq');
const DT = require('../lib/detect-tests');
const TG = require('../lib/targeted');
const S = require('../lib/studio');

const POSIX = process.platform !== 'win32';
// le cartelle difficili di un monorepo: spazi, apostrofo, &, parentesi, #, $, %, lettere accentate e non latine
const HARD = ["my app", "l'app & co (beta) #1", 'prezzi $HOME `x`', 'caffè ü 测试', '100%PATH%', 'semi;colon|pipe'];

function tree(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-paths-')));
  const dir = path.join(root, 'mono repo è');
  fs.mkdirSync(dir);
  for (const [f, c] of Object.entries(files)) {
    const p = path.join(dir, ...f.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof c === 'string' ? c : JSON.stringify(c));
  }
  return dir;
}
// uno script di test che lascia un segno nella cartella in cui gira davvero
const MARK = 'echo "$PWD" > ran.txt\necho "1 passed"\n';

test('protezione dei percorsi: sh con gli apostrofi, cmd.exe con le virgolette e il % spezzato; i nomi semplici restano come sono', () => {
  assert.strictEqual(SQ.quote('modules/app', 'linux'), 'modules/app');
  assert.strictEqual(SQ.quote('modules/app', 'win32'), 'modules/app');
  assert.strictEqual(SQ.quote('my app', 'linux'), "'my app'");
  assert.strictEqual(SQ.quote("l'app & co (beta) #1", 'darwin'), "'l'\\''app & co (beta) #1'");
  assert.strictEqual(SQ.quote('prezzi $HOME `x`', 'linux'), "'prezzi $HOME `x`'", 'fra apostrofi niente si espande');
  assert.strictEqual(SQ.quote("l'app & co (beta) #1", 'win32'), "\"l'app & co (beta) #1\"");
  assert.strictEqual(SQ.quote('prezzi $HOME', 'win32'), '"prezzi $HOME"', 'in cmd.exe $ è una lettera: nessuna barra in più');
  assert.strictEqual(SQ.quote('100%PATH%', 'win32'), '"100"^%"PATH"^%""', '%PATH% non diventa mai la variabile');
  assert.strictEqual(SQ.quote('a=b,c', 'win32'), '"a=b,c"', 'in cmd.exe = e , separano gli argomenti');
  assert.strictEqual(SQ.quote('caffè', 'linux'), "'caffè'");
  assert.throws(() => SQ.quote('a\nb', 'linux'), /control character/);
  assert.throws(() => SQ.quote('a"b', 'win32'), /double quote/);
  assert.strictEqual(SQ.inDir('', 'npm test', 'win32'), 'npm test');
  assert.strictEqual(SQ.inDir('my app', 'npm test', 'win32'), 'cd "my app" && npm test');
  // ogni forma si rilegge uguale (anche le vecchie: «cd "a b"», con \" e \$)
  for (const p of [...HARD, 'modules/app']) for (const pl of ['linux', 'darwin', 'win32']) {
    if (pl === 'win32' && p.includes('"')) continue;
    assert.deepStrictEqual(SQ.parseCd(SQ.inDir(p, 'npm test', pl), pl), { rel: p, rest: 'npm test' }, `${pl}: ${p}`);
  }
  assert.deepStrictEqual(SQ.parseCd('cd "a b" && npm test'), { rel: 'a b', rest: 'npm test' });
  assert.deepStrictEqual(SQ.parseCd('cd "x\\$y" && go test ./...'), { rel: 'x$y', rest: 'go test ./...' });
  assert.strictEqual(SQ.parseCd('cd my app && npm test'), null, 'una cartella con spazi senza virgolette non è un «cd» valido');
  assert.strictEqual(SQ.parseCd("cd 'aperto && npm test"), null);
  assert.strictEqual(SQ.parseCd('npm test'), null);
});

test('sh vero: la cartella protetta arriva intera al comando, senza espandere niente', { skip: !POSIX }, () => {
  for (const p of [...HARD, 'a"b', "it's", 'x\\y']) {
    const got = execFileSync('/bin/sh', ['-c', `printf '%s' ${SQ.quote(p, 'linux')}`], { encoding: 'utf8', env: { ...process.env, HOME: '/casa', PATH: process.env.PATH } });
    assert.strictEqual(got, p, p);
  }
});

test('monorepo con cartelle dai nomi difficili: i comandi riconosciuti girano davvero nella cartella giusta (S.runCommand)', { skip: !POSIX }, async () => {
  const files = { 'package.json': { name: 'mono', private: true } };
  for (const d of HARD) files[`pacchetti/${d}/run_tests.sh`] = MARK;
  const dir = tree(files);
  const cands = DT.scan(dir, { platform: 'linux' });
  assert.strictEqual(cands.length, HARD.length, cands.map(c => c.command).join('\n'));
  for (const d of HARD) {
    const c = cands.find(x => x.dir === `pacchetti/${d}`);
    assert.ok(c, d);
    assert.strictEqual(c.command, `cd ${SQ.quote(`pacchetti/${d}`, 'linux')} && bash run_tests.sh`);
    const r = await S.runCommand(dir, c.command, { timeoutMs: 20000 });
    assert.strictEqual(r.ok, true, `${c.command}\n${r.tail}`);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'pacchetti', d, 'ran.txt'), 'utf8').trim(), path.join(dir, 'pacchetti', d), 'ha girato lì');
  }
  // la configurazione automatica (quella di «Sistema tutto automaticamente») salva comandi che rispondono
  const two = tree({ "web & co/run_tests.sh": MARK, "api (v2) l'ultima/pytest.ini": '' });
  const r = await DT.autoConfigure(two, (d, cmd, o) => S.runCommand(d, cmd, o), { cands: DT.scan(two, { platform: 'linux' }) });
  assert.strictEqual(r.verified.find(v => v.cand.eco === 'script').res.ok, true, JSON.stringify(r.failed.map(f => [f.cand.command, f.res.reason])));
  assert.ok(r.suites.some(s => s.command === "cd 'web & co' && bash run_tests.sh"), JSON.stringify(r.suites));
  assert.ok(fs.existsSync(path.join(two, 'web & co', 'ran.txt')));
});

test('Windows (cmd.exe) e macOS simulati: stessi candidati, cartelle protette per la loro shell', () => {
  const dir = tree({ "l'app & co (beta) #1/pytest.ini": '', '100%PATH%/go.mod': 'module x\n', 'my app/package.json': { scripts: { test: 'vitest run' }, devDependencies: { vitest: '1' } }, 'java (x)/pom.xml': '', 'java (x)/mvnw.cmd': '' });
  const win = DT.scan(dir, { platform: 'win32' });
  const by = (list, d) => list.filter(c => c.dir === d).map(c => [c.command, c.list]);
  assert.deepStrictEqual(by(win, "l'app & co (beta) #1"), [["cd \"l'app & co (beta) #1\" && python -m pytest -q", "cd \"l'app & co (beta) #1\" && python -m pytest --collect-only -q"]]);
  assert.deepStrictEqual(by(win, '100%PATH%'), [['cd "100"^%"PATH"^%"" && go test ./...', 'cd "100"^%"PATH"^%"" && go test -list . ./...']]);
  assert.deepStrictEqual(by(win, 'my app'), [['cd "my app" && npm test', 'cd "my app" && npx --no-install vitest list']]);
  assert.deepStrictEqual(by(win, 'java (x)'), [['cd "java (x)" && mvnw.cmd -q test', null]], 'il wrapper di Windows');
  const mac = DT.scan(dir, { platform: 'darwin' });
  assert.deepStrictEqual(by(mac, "l'app & co (beta) #1")[0][0], "cd 'l'\\''app & co (beta) #1' && python -m pytest -q");
  assert.deepStrictEqual(by(mac, 'java (x)')[0][0], "cd 'java (x)' && ./mvnw -q test");
  // un nome con un a capo non si può scrivere in un comando: la cartella si salta, il resto si riconosce
  if (POSIX) {
    fs.mkdirSync(path.join(dir, 'a\ncapo'));
    fs.writeFileSync(path.join(dir, 'a\ncapo', 'go.mod'), 'module y\n');
    const again = DT.scan(dir, { platform: 'linux' });
    assert.ok(!again.some(c => c.dir.includes('\n')));
    assert.strictEqual(again.length, mac.length);
    assert.ok(!S.testCandidates(dir).some(c => c.cmd.includes('\n')), 'nemmeno nella gestione delle suite');
  }
});

test('gestione delle suite (S.testCandidates): «cd» e «npm --prefix» con la cartella protetta', () => {
  const dir = tree({ "web & co/package.json": { scripts: { test: 'vitest run', 'test:e2e': 'playwright test' } }, "api (v2) l'ultima/pytest.ini": '' });
  const c = S.testCandidates(dir).map(x => x.cmd);
  const q = p => SQ.quote(p);
  assert.ok(c.includes(`npm --prefix ${q('web & co')} test`), c.join('\n'));
  assert.ok(c.includes(`npm --prefix ${q('web & co')} run test:e2e`), c.join('\n'));
  assert.ok(c.includes(`cd ${q("api (v2) l'ultima")} && python -m pytest -q`), c.join('\n'));
});

test('comando mirato: legge il «cd» protetto, protegge i file per la shell giusta, gira davvero', async () => {
  const tests = ["web & co/src/a b.test.js", "web & co/src/$x.test.js", 'altro/z.test.js'];
  // sh: apostrofi
  const lin = TG.targetedCommand("cd 'web & co' && npx vitest run", tests, null, 'linux');
  assert.deepStrictEqual(lin, { runner: 'vitest', command: "cd 'web & co' && npx vitest run 'src/a b.test.js' 'src/$x.test.js'", files: tests.slice(0, 2) });
  // cmd.exe: virgolette senza barre (in cmd \$ resterebbe nel nome del file)
  const win = TG.targetedCommand('cd "web & co" && npx vitest run', tests, null, 'win32');
  assert.deepStrictEqual(win, { runner: 'vitest', command: 'cd "web & co" && npx vitest run "src/a b.test.js" "src/$x.test.js"', files: tests.slice(0, 2) });
  // il comando che il riconoscimento scrive si rilegge (prima il & nel nome rompeva la lettura del «cd»)
  const py = TG.targetedCommand(SQ.inDir("l'app & co", 'python -m pytest -q', 'linux'), ["l'app & co/tests/test_a.py"], null, 'linux');
  assert.strictEqual(py.command, "cd 'l'\\''app & co' && python -m pytest -q tests/test_a.py");
  // npm --prefix con la cartella protetta: lo script di package.json di quella cartella
  const pk = tree({ 'web & co/package.json': { scripts: { test: 'vitest run' } } });
  const pre = TG.targetedCommand(`npm --prefix ${SQ.quote('web & co', 'linux')} test`, tests, pk, 'linux');
  assert.deepStrictEqual(pre, { runner: 'vitest', command: "cd 'web & co' && npx vitest run 'src/a b.test.js' 'src/$x.test.js'", files: tests.slice(0, 2) });
  // un file con un a capo: ripiego dichiarato, nessuna eccezione
  const nl = TG.targetedCommand('npx vitest run', ['a\nb.test.js'], null, 'linux');
  assert.match(nl.fallback, /non si può scrivere nel comando/);
  if (!POSIX) return;
  // davvero, con sh: node --test su un file in una cartella difficile
  const dir = tree({ 'web & co/src/a b.test.js': "require('node:test')('ok', () => {});\n", 'web & co/src/$x.test.js': "require('node:test')('ok2', () => {});\n" });
  const r = TG.targetedCommand("cd 'web & co' && node --test", ['web & co/src/a b.test.js', 'web & co/src/$x.test.js'], dir, 'linux');
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const out = await new Promise(res => require('child_process').exec(r.command, { cwd: dir, env }, (e, so, se) => res({ ok: !e, text: so + se })));
  assert.strictEqual(out.ok, true, `${r.command}\n${out.text}`);
  assert.match(out.text, /^(?:#|ℹ) pass 2$/m);
});

// Una cartella che comincia con «-» (per esempio «-app»): «cd -app» e «npm --prefix -app» la prenderebbero per
// un'opzione. Si scrive «./-app» (in cmd.exe «cd -app» va già bene e il comando resta com'era).
test('cartelle che cominciano con «-»: riconoscimento, suite e comando mirato girano davvero lì', { skip: !POSIX }, async () => {
  const MARKJS = "node -e \"require('fs').writeFileSync('ran.txt', process.cwd())\"";
  const dir = tree({ '-app/run_tests.sh': MARK, '-web/package.json': { scripts: { test: MARKJS } }, 'pkg/-sub/run_tests.sh': MARK, "-l'x & $y/run_tests.sh": MARK });
  const cands = DT.scan(dir, { platform: 'linux' });
  for (const d of ['-app', 'pkg/-sub', "-l'x & $y"]) {
    const c = cands.find(x => x.dir === d && x.eco === 'script');
    assert.ok(c, d);
    const r = await S.runCommand(dir, c.command, { timeoutMs: 20000 });
    assert.strictEqual(r.ok, true, `${c.command}\n${r.tail}`);
    assert.strictEqual(fs.readFileSync(path.join(dir, ...d.split('/'), 'ran.txt'), 'utf8').trim(), path.join(dir, ...d.split('/')), `${c.command}: ha girato lì`);
  }
  // la gestione delle suite: «cd» e «npm --prefix»
  const sc = S.testCandidates(dir).map(x => x.cmd);
  for (const cmd of sc.filter(x => /-app|-web/.test(x))) {
    fs.rmSync(path.join(dir, cmd.includes('-web') ? '-web' : '-app', 'ran.txt'), { force: true });
    const r = await S.runCommand(dir, cmd, { timeoutMs: 60000 });
    assert.strictEqual(r.ok, true, `${cmd}\n${r.tail}`);
    assert.ok(fs.existsSync(path.join(dir, cmd.includes('-web') ? '-web' : '-app', 'ran.txt')), `${cmd}: ha girato lì`);
  }
  assert.ok(sc.some(x => x.includes('-web')) && sc.some(x => x.includes('-app')), sc.join('\n'));
  // comando mirato: dal «cd ./-app» riletto, il «cd» riscritto resta valido
  const t = tree({ '-app/a.test.js': "require('node:test')('ok', () => {});\n" });
  const r = TG.targetedCommand(SQ.inDir('-app', 'node --test', 'linux'), ['-app/a.test.js'], t, 'linux');
  assert.deepStrictEqual(r.files, ['-app/a.test.js']);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const out = await new Promise(res => require('child_process').exec(r.command, { cwd: t, env }, (e, so, se) => res({ ok: !e, text: so + se })));
  assert.strictEqual(out.ok, true, `${r.command}\n${out.text}`);
  assert.match(out.text, /^(?:#|ℹ) pass 1$/m);
  // in cmd.exe il comando non cambia (cd -app non è un'opzione: verificato con cmd.exe vero)
  assert.strictEqual(SQ.inDir('-app', 'npm test', 'win32'), 'cd -app && npm test');
  assert.deepStrictEqual(SQ.parseCd(SQ.inDir('-app', 'npm test', 'linux')), { rel: './-app', rest: 'npm test' });
});

// git ls-files senza -z scrive i nomi non ASCII fra virgolette, con gli ottali («"caff\303\250.test.js"»): il comando
// mirato non trovava i test con lettere accentate.
test('test mirati: i file di test con lettere accentate, spazi e simboli si trovano col loro nome vero', async () => {
  const dir = tree({ 'test/caffè.test.js': '', 'test/a b.test.js': '', 'test/测试.test.js': '', "test/l'x & $y.test.js": '', 'test/semplice.test.js': '' });
  const sh = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  sh('init', '-q'); sh('add', 'test/caffè.test.js', 'test/a b.test.js'); // tracciati e nuovi
  const got = (await TG.listTests(dir)).sort();
  assert.deepStrictEqual(got, ['test/a b.test.js', 'test/caffè.test.js', "test/l'x & $y.test.js", 'test/semplice.test.js', 'test/测试.test.js'].sort());
});

// ^ è un carattere di escape solo per cmd.exe: in sh è una lettera («cd a^b» è la cartella a^b, non ab).
test('lettura del «cd»: ^ è un escape solo in cmd.exe; i comandi salvati su Windows si rileggono come prima', async () => {
  assert.deepStrictEqual(SQ.parseCd('cd a^b && npm test', 'linux'), { rel: 'a^b', rest: 'npm test' });
  assert.deepStrictEqual(SQ.parseCd("cd 'x^y' && npm test", 'darwin'), { rel: 'x^y', rest: 'npm test' });
  assert.strictEqual(SQ.readWord('a^b', 0, 'linux').value, 'a^b');
  // Windows: com'era
  assert.deepStrictEqual(SQ.parseCd('cd "100"^%"PATH"^%"" && go test ./...', 'win32'), { rel: '100%PATH%', rest: 'go test ./...' });
  assert.deepStrictEqual(SQ.parseCd('cd a^&b && npm test', 'win32'), { rel: 'a&b', rest: 'npm test' });
  assert.strictEqual(SQ.readWord('a^b', 0, 'win32').value, 'ab');
  // il comando mirato in sh resta nella cartella a^b, e ci gira davvero
  const r = TG.targetedCommand('cd a^b && node --test', ['a^b/x.test.js'], null, 'linux');
  assert.deepStrictEqual(r, { runner: 'node', command: "cd 'a^b' && node --test x.test.js", files: ['a^b/x.test.js'] });
  if (!POSIX) return;
  const dir = tree({ 'a^b/x.test.js': "require('node:test')('ok', () => {});\n" });
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const out = await new Promise(res => require('child_process').exec(r.command, { cwd: dir, env }, (e, so, se) => res({ ok: !e, text: so + se })));
  assert.strictEqual(out.ok, true, `${r.command}\n${out.text}`);
  assert.match(out.text, /^(?:#|ℹ) pass 1$/m);
});
