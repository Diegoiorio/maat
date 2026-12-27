'use strict';
require('./lang-it');
// Ciclo 15 di revisione (0.19.4): «time -f '...'» ripetuto (prima esponenziale), opzioni lunghe con valore separato
// («time --format X», «nice --adjustment N»), «command -p», regole con più obiettivi e righe di continuazione nelle
// ricette. Casi presi dalle sonde del revisore della sicurezza. Nessuna pubblicazione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dd = require('../lib/deploy-detect');
const made = [];
const tmp = p => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const put = (d, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } };
const rk = (d, c) => dd.devRiskInfo(d, c);
const show = r => JSON.stringify({ risk: r.risk, files: r.files, un: r.unresolved });

test('R15-1 tempi con «time -f \'%e\'» ripetuto e con opzioni miste fra apici', () => {
  const d = tmp('maat-r15t-');
  const cases = ["time -f '%e' ".repeat(30), 'time ' + "-f '%e' ".repeat(30), 'time ' + "-o 'a b' -f \"%e\" ".repeat(30), 'time ' + "--format '%e' ".repeat(30)];
  for (const p of cases) {
    const t0 = Date.now(); rk(d, p + 'zzz'); const ms = Date.now() - t0;
    assert.ok(ms < 2000, `${p.slice(0, 20)}: ${ms} ms`);
  }
});

test('R15-2 strumenti dietro time con formato fra apici o opzioni lunghe, nice --adjustment N e command -p', () => {
  const d = tmp('maat-r15r-');
  for (const c of ["time -f '%e s' turbo run deploy", 'time -f "%e %M" turbo run deploy', "time --format '%e' turbo run deploy", 'time --output t.log turbo run deploy',
    'time --format=%e turbo run deploy', 'time -p turbo run deploy', '/usr/bin/time -v turbo run deploy', 'nice --adjustment 5 turbo run deploy',
    'nice --adjustment=5 turbo run deploy', 'command -p turbo run deploy', 'command turbo run deploy']) {
    const r = rk(d, c);
    assert.ok((r.ws || []).includes('turbo'), `${c}: ${JSON.stringify(r)}`);
  }
});

test('R15-3 regola con più obiettivi usata come prerequisito: la ricetta conta', () => {
  for (const pre of ['upload', 'sync']) {
    const d = tmp('maat-r15m-');
    put(d, { 'Makefile': `deploy-dev: ${pre}\nupload sync:\n\tvercel deploy --prod\n` });
    const r = rk(d, 'make deploy-dev');
    assert.strictEqual(r.risk, 'prod', `${pre} ${show(r)}`);
  }
});

test('R15-4 riga di ricetta che continua senza tab dopo «\\»: la continuazione conta', () => {
  const d = tmp('maat-r15c-');
  put(d, { 'Makefile': 'deploy-dev:\n\techo inizio && \\\nvercel deploy --prod\n' });
  const r = rk(d, 'make deploy-dev');
  assert.strictEqual(r.risk, 'prod', show(r));
});

test('R15-5 una riga senza «\\» finale chiude la ricetta: la riga seguente non è ricetta', () => {
  const d = tmp('maat-r15n-');
  put(d, { 'Makefile': 'deploy-dev:\n\techo inizio\nvercel deploy --prod\n' });
  const r = rk(d, 'make deploy-dev');
  assert.notStrictEqual(r.risk, 'prod', show(r));
});

test('R15-6 più di 50 obiettivi su una riga: segnalato', () => {
  const d = tmp('maat-r15k-');
  put(d, { 'Makefile': 'deploy-dev: a1\n' + Array.from({ length: 60 }, (_, i) => `a${i + 1}`).join(' ') + ':\n\ttrue\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok((r.unresolved || []).includes('make a1: troppi obiettivi su una riga'), show(r));
});

test('R15-7 obiettivo con «:» semplice definito più di 50 volte, la produzione nell\'ultima ricetta: ambiguo', () => {
  const d = tmp('maat-r15s-');
  put(d, { 'Makefile': 'deploy-dev:\n\ttrue\n\n'.repeat(50) + 'deploy-dev:\n\tvercel deploy --prod\n' });
  const r = rk(d, 'make deploy-dev');
  assert.ok((r.unresolved || []).includes('make deploy-dev: troppe righe'), show(r));
});
