'use strict';
require('./lang-it');
// S.runCommand al tempo scaduto: si fermano i test, non solo la shell che li ha lanciati (sh -c «…; …» resta il padre
// dei comandi). Prima, fuori da Windows, child.kill() fermava solo sh: i test restavano vivi e, tenendo aperta l'uscita,
// la promessa non si risolveva finché non finivano da soli (la verifica di «Sistema tutto» restava appesa).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/studio');

const POSIX = process.platform !== 'win32';
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('tempo scaduto: si ferma tutto l\'albero dei processi e la corsa finisce subito', { skip: !POSIX, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rc-'));
  const pidFile = path.join(dir, 'pid');
  // un processo nipote che vive 30 s e tiene aperta l'uscita: sh resta il suo padre perché dopo c'è un altro comando.
  // sleep e non node: sotto carico node impiegava più del tempo concesso a partire e il pid non c'era ancora
  const cmd = `sleep 30 & echo $! > pid; wait $!; echo dopo`;
  const t0 = Date.now();
  const r = await S.runCommand(dir, cmd, { timeoutMs: 1500 });
  const ms = Date.now() - t0;
  assert.strictEqual(r.timedOut, true);
  assert.strictEqual(r.ok, false);
  assert.ok(ms < 15000, `la corsa è finita dopo ${ms} ms: i test sono rimasti vivi fino alla fine`);
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  const end = Date.now() + 3000;
  while (alive(pid) && Date.now() < end) await new Promise(res => setTimeout(res, 50));
  assert.ok(!alive(pid), 'il processo dei test è ancora vivo');
  assert.doesNotMatch(r.tail, /dopo/, 'il comando dopo non è partito');
});

test('corsa normale: codice d\'uscita e uscita come prima, anche con più comandi', { skip: !POSIX }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rc-'));
  const r = await S.runCommand(dir, 'echo uno; echo due >&2; exit 4');
  assert.strictEqual(r.code, 4);
  assert.strictEqual(r.ok, false);
  assert.match(r.tail, /uno/);
  assert.match(r.tail, /due/);
  assert.ok(!r.timedOut);
});

// Il conteggio dei test dall'uscita (S.summarizeTests), con l'uscita vera di node --test di questa versione di node:
// TAP (il predefinito senza terminale fino a node 22) e spec (il predefinito da node 23-24). Prima, nel TAP, «1..2» di
// un gruppo e l'«ok 5» della riga dopo davano «2 passati» invece di 6.
test('conteggio dei test: l\'uscita vera di node --test, reporter TAP e spec, con gruppi e un test rotto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rc-'));
  fs.writeFileSync(path.join(dir, 'x.test.js'), [
    "const test = require('node:test'); const assert = require('assert');",
    "test('uno', () => {}); test('due', () => {}); test('tre', () => {}); test('rotto', () => assert.strictEqual(1, 2));",
    "test('gruppo', async t => { await t.test('dentro 1', () => {}); await t.test('dentro 2', () => {}); });",
  ].join('\n'));
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  for (const rep of ['tap', 'spec']) {
    const r = require('child_process').spawnSync(process.execPath, ['--test', `--test-reporter=${rep}`, 'x.test.js'], { cwd: dir, env, encoding: 'utf8' });
    const out = r.stdout + r.stderr;
    assert.deepStrictEqual(S.summarizeTests(out), { passed: 6, failed: 1 }, `${process.version} ${rep}:\n${out.slice(-800)}`);
  }
  // i formati di sempre, su una riga
  assert.deepStrictEqual(S.summarizeTests('  3 passing (5ms)\n  1 failing\n'), { passed: 3, failed: 1, unnamed: 1 }, 'mocha');
  assert.deepStrictEqual(S.summarizeTests(' Tests  1 failed | 3 passed (4)'), { passed: 3, failed: 1 }, 'vitest');
  assert.deepStrictEqual(S.summarizeTests('test result: ok. 3 passed; 0 failed; 0 ignored'), { passed: 3, failed: 0 }, 'cargo');
});

// «Nessun test» dall'uscita di node --test: «# tests 0» (TAP) e «ℹ tests 0» (spec), che node stampa (con il codice 0)
// quando non trova file di test. Prima la verifica del comando (DT.verify, usata da «Sistema tutto») lo dava per buono
// («i test passano»). Un file senza test, invece, node lo conta come un test: lì non si può capire dall'uscita.
test('verifica del comando: node --test senza file di test non vale come comando con dei test (TAP e spec)', async () => {
  const DT = require('../lib/detect-tests');
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rc-'));
  fs.writeFileSync(path.join(none, 'index.js'), 'module.exports = 1;\n');
  const one = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rc-'));
  fs.writeFileSync(path.join(one, 'uno.test.js'), "require('node:test')('ok', () => {});\n");
  const ctx = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT; // il comando gira come lo lancerebbe l'utente
  try {
    for (const rep of ['tap', 'spec']) {
      const cand = { command: `node --test --test-reporter=${rep}` };
      const a = await DT.verify(none, cand, S.runCommand);
      assert.deepStrictEqual([a.ok, a.reason], [false, 'nessun test trovato'], `${rep}: ${a.tail}`);
      const b = await DT.verify(one, cand, S.runCommand);
      assert.deepStrictEqual([b.ok, b.how], [true, 'run'], `${rep}: ${b.tail}`);
    }
  } finally { if (ctx !== undefined) process.env.NODE_TEST_CONTEXT = ctx; }
  // le altre righe con un numero non sono «nessun test»
  assert.ok(!DT.NO_TESTS.test('# tests 10\n# pass 10'));
  assert.ok(!DT.NO_TESTS.test('ℹ tests 0 failed'), 'solo la riga del riepilogo');
  assert.ok(DT.NO_TESTS.test('# tests 0\r\n# pass 0\r\n'), 'anche con i fine riga di Windows');
});
