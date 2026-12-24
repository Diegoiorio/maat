'use strict';
require('./lang-it');
// Programmi .cmd/.bat su Windows (codex.cmd di npm, un gh finto): da Node 18.20.2/20.12 execFile senza shell dà EINVAL,
// quindi partono da cmd.exe /d /s /c con gli argomenti protetti; nessun argomento può aggiungere un comando.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../lib/proc');

test('isBatch: solo .cmd/.bat e solo su Windows', () => {
  assert.strictEqual(P.isBatch('C:\\npm\\codex.cmd', 'win32'), true);
  assert.strictEqual(P.isBatch('C:\\x\\Y.BAT', 'win32'), true);
  assert.strictEqual(P.isBatch('C:\\x\\claude.exe', 'win32'), false);
  assert.strictEqual(P.isBatch('/usr/bin/codex.cmd', 'linux'), false);
  assert.strictEqual(P.isBatch('', 'win32'), false);
});

test('plan: un .exe o un programma fuori da Windows parte com\'è, con le stesse opzioni', () => {
  const o = { timeout: 5, windowsHide: true };
  assert.deepStrictEqual(P.plan('C:\\a\\claude.exe', ['auth', 'status'], o, 'win32'), { file: 'C:\\a\\claude.exe', args: ['auth', 'status'], options: o });
  assert.deepStrictEqual(P.plan('/bin/codex.cmd', ['x'], o, 'linux'), { file: '/bin/codex.cmd', args: ['x'], options: o });
});

test('plan: un .cmd su Windows passa da cmd.exe /d /s /c con la riga verbatim e senza shell', () => {
  const p = P.plan('C:\\Program Files\\npm\\codex.cmd', ['login', 'status'], { timeout: 9, shell: true }, 'win32', 'C:\\Windows\\system32\\cmd.exe');
  assert.strictEqual(p.file, 'C:\\Windows\\system32\\cmd.exe');
  assert.deepStrictEqual(p.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.strictEqual(p.args[3], '"C:\\Program^ Files\\npm\\codex.cmd ^"login^" ^"status^""');
  assert.strictEqual(p.options.windowsVerbatimArguments, true);
  assert.strictEqual(p.options.shell, undefined, 'mai shell: true');
  assert.strictEqual(p.options.timeout, 9);
  assert.strictEqual(P.plan('x.cmd', [], {}, 'win32', null).file, 'cmd.exe');
});

test('escapeArg: virgolette, barre rovesciate e caratteri speciali di cmd non escono dall\'argomento', () => {
  assert.strictEqual(P.escapeArg('plain'), '^"plain^"');
  assert.strictEqual(P.escapeArg('a b'), '^"a^ b^"');
  assert.strictEqual(P.escapeArg('a&calc'), '^"a^&calc^"');
  assert.strictEqual(P.escapeArg('x|y>z<w'), '^"x^|y^>z^<w^"');
  assert.strictEqual(P.escapeArg('%PATH%'), '^"^%PATH^%^"');
  assert.strictEqual(P.escapeArg('say "hi"'), '^"say^ \\^"hi\\^"^"');
  assert.strictEqual(P.escapeArg('dir\\'), '^"dir\\\\^"', 'la \\ finale raddoppia: non mangia la virgoletta di chiusura');
  assert.strictEqual(P.escapeArg('a\\"b'), '^"a\\\\\\^"b^"');
  assert.strictEqual(P.escapeArg(''), '^"^"', 'un argomento vuoto resta un argomento');
  // dopo la riga nessun carattere speciale resta senza ^ davanti
  for (const a of ['a&b', '(x)', 'p|q', 'r^s', '!v!', 'k;l,m']) {
    const e = P.escapeArg(a);
    assert.ok(!/[&|<>()%!;,^"]/.test(e.replace(/\^./g, '')), `${a} → ${e}`);
  }
});

test('cmdArgs: un a capo in un argomento non si può proteggere: errore invece di una riga sbagliata', () => {
  assert.throws(() => P.cmdArgs('x.cmd', ['a\nb']));
  assert.throws(() => P.cmdArgs('x\r.cmd', []));
});

test('execFile: su Windows un .cmd riceve gli argomenti così come sono (anche con & | % e virgolette)', { skip: process.platform !== 'win32' && 'solo su Windows' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat proc & co-'));
  const echo = path.join(dir, 'echo args.cmd');
  const js = path.join(dir, 'echo.js');
  fs.writeFileSync(js, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  fs.writeFileSync(echo, `@"${process.execPath}" "${js}" %*\r\n`);
  const args = ['auth', 'a b', 'x&echo PWNED', '%PATH%', 'say "hi"', 'end\\'];
  const out = await new Promise((res, rej) => P.execFile(echo, args, { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (e, so) => e ? rej(e) : res(so)));
  assert.deepStrictEqual(JSON.parse(out), args);
});

test('claude, codex e gh partono da lib/proc (che sa avviare i .cmd), non da child_process', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const ext = read('extension.js');
  const run = ext.slice(ext.indexOf('function runClaude'), ext.indexOf('function runClaude') + 2500);
  assert.match(run, /require\('\.\/lib\/proc'\)\.execFile\(exe/);
  for (const f of ['lib/issues.js', 'lib/pr.js']) {
    assert.match(read(f), /const \{ execFile \} = require\('\.\/proc'\);/, f);
    assert.doesNotMatch(read(f), /require\('child_process'\)/, f);
  }
});
